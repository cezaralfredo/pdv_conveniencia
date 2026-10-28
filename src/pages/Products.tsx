import React, { useState, useEffect, useMemo, useDeferredValue, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { getProducts, saveProducts, saveProduct, saveProductFast, adjustProductStock, savePackagesConfigOnly, disableAllPromotions, deleteProduct, Product, getCategories, saveCategories, deleteCategory, Category, getUnits, saveUnits, deleteUnit, Unit, getRoles, getCurrentUser, getCompanySettings, saveCompanySettings, CompanySettings, apiFetch, isInitialSyncComplete, ensureProductImagesLoaded } from '@/store/data';
import { Skeleton } from '@/components/ui/skeleton';
import { useDataSync } from '@/hooks/useDataSync';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AdminAuthModal } from '@/components/AdminAuthModal';
import { CategoryOrderCard } from '@/components/CategoryOrderCard';
import { QuickPriceModal } from '@/components/QuickPriceModal';
import { SharePriceCardModal } from '@/components/SharePriceCardModal';
import { Plus, Minus, Search, Edit, Trash2, Package, Image as ImageIcon, Calculator, Calendar, Truck, History, TrendingUp, Upload, X, Minimize2, Printer, DollarSign, MessageCircle, Check } from 'lucide-react';
import { formatCurrency, parseCurrency, formatCurrencyInput, formatStockDisplay } from '@/lib/utils';
import { printOfferA4 } from '@/lib/print';
import { useVirtualizer } from '@tanstack/react-virtual';
import { motion, AnimatePresence } from 'motion/react';
import { toast } from 'sonner';
import { compressImageDataUrl } from '@/lib/imageCompression';

// --- helpers defined outside the component so React never sees a new type on re-render ---
const getProductInitials = (name: string) => {
  const words = name.trim().split(/\s+/);
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
};

const getProductColor = (name: string) => {
  const palette = ['#e11d48','#7c3aed','#0284c7','#059669','#d97706','#db2777','#4f46e5','#0891b2'];
  let h = 0;
  for (let i = 0; i < name.length; i++) h = name.charCodeAt(i) + ((h << 5) - h);
  return palette[Math.abs(h) % palette.length];
};

const sameProductsSnapshot = (prev: Product[], next: Product[]) => {
  if (prev === next) return true;
  if (prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i++) {
    const a = prev[i];
    const b = next[i];
    if (
      a.id !== b.id ||
      a.stock !== b.stock ||
      a.buyPrice !== b.buyPrice ||
      a.sellPrice !== b.sellPrice ||
      a.wholesalePrice !== b.wholesalePrice ||
      a.boxPrice !== b.boxPrice ||
      a.promoPrice !== b.promoPrice ||
      a.promoActive !== b.promoActive ||
      a.name !== b.name ||
      a.category !== b.category ||
      a.imageUrl !== b.imageUrl
    ) {
      return false;
    }
  }
  return true;
};

const sameCategoriesSnapshot = (prev: Category[], next: Category[]) => {
  if (prev === next) return true;
  if (prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i++) {
    if (prev[i].id !== next[i].id || prev[i].name !== next[i].name || prev[i].description !== next[i].description) {
      return false;
    }
  }
  return true;
};

const sameUnitsSnapshot = (prev: Unit[], next: Unit[]) => {
  if (prev === next) return true;
  if (prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i++) {
    if (prev[i].id !== next[i].id || prev[i].name !== next[i].name || prev[i].abbreviation !== next[i].abbreviation) {
      return false;
    }
  }
  return true;
};


const ProductAvatar = React.memo(({ product, size = 'md' }: { product: Product; size?: 'sm' | 'md' }) => {
  const dim = size === 'sm' ? 32 : 40;
  const [imageFailed, setImageFailed] = useState(false);
  if (product.imageUrl && !imageFailed) {
    return <img src={product.imageUrl} alt={product.name} className="w-full h-full object-cover" onError={() => setImageFailed(true)} />;
  }
  return (
    <div
      className="w-full h-full flex items-center justify-center text-white font-black"
      style={{ backgroundColor: getProductColor(product.name), fontSize: dim === 32 ? 11 : 13 }}
    >
      {getProductInitials(product.name)}
    </div>
  );
});

const StockBadge = React.memo(({ product, productById }: { product: Product, productById: Map<string, Product> }) => {
  const badge = useMemo(() => {
    const baseClasses = "px-2 py-1 rounded-lg text-xs font-extrabold whitespace-nowrap inline-flex items-center";
    if (product.isKit) {
      if (!product.kitItems || product.kitItems.length === 0)
        return <span className={`${baseClasses} bg-[#f4f3ef] text-zinc-600`}>Vazio</span>;

      let minStock = Infinity;
      for (const ki of product.kitItems) {
        const p = productById.get(ki.productId);
        const avail = p ? Math.floor(p.stock / ki.quantity) : 0;
        if (avail < minStock) minStock = avail;
      }

      if (minStock <= 0) return <span className={`${baseClasses} bg-red-100 text-red-800`}>Indisponível</span>;
      return <span className={`${baseClasses} bg-amber-100 text-amber-900 border border-amber-300`}>{minStock} kits</span>;
    }
    const stock = product.stock;
    const label = formatStockDisplay(stock, product.boxQuantity, product.isWeighted, product.boxType).replace(' em estoque', '').toLowerCase();
    if (stock <= 0) return <span className={`${baseClasses} bg-red-100 text-red-800`}>Esgotado</span>;
    if (stock < 10) return <span className={`${baseClasses} bg-orange-100 text-orange-800`}>Baixo · {label}</span>;
    return <span className={`${baseClasses} bg-green-100 text-green-800`}>{label}</span>;
  }, [product, productById]);

  return badge;
});

const ProductRowMobile = React.memo(({
  product,
  productById,
  onEdit,
  onEditModal,
  onEditPrice,
  onDelete,
  onPrintA4,
  onSharePrice,
  isSelected,
  onToggleSelect,
  style
}: {
  product: Product,
  productById: Map<string, Product>,
  onEdit: (p: Product) => void,
  onEditModal?: (p: Product) => void,
  onEditPrice: (p: Product) => void,
  onDelete: (id: string) => void,
  onPrintA4: (p: Product) => void,
  onSharePrice?: (p: Product, e: React.MouseEvent) => void,
  isSelected?: boolean,
  onToggleSelect?: (id: string, e: React.MouseEvent) => void,
  style?: React.CSSProperties
}) => {
  const sellPrice = product.isWeighted ? (product.pricePerKg || product.sellPrice) : product.sellPrice;

  const handleEditClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    const user = getCurrentUser();
    const roles = getRoles();
    if (user) {
      const role = roles.find(r => r.id === user.roleId);
      if (role && !role.permissions.includes('editar_produto') && role.id !== 'admin' && role.id !== 'gerente') {
        toast.error('Você não tem permissão para editar produtos. Peça a um gerente.');
        return;
      }
    }
    if (onEditModal) {
      onEditModal(product);
    } else {
      onEdit(product);
    }
  };

  return (
    <div 
      className={`px-3 py-3 flex items-start gap-2.5 border-b border-[#f0eee9] transition-colors ${
        isSelected ? 'bg-emerald-50/70' : ''
      }`} 
      style={style}
    >
      {/* CHECKBOX - Área de clique expandida e isolada */}
      <div 
        className="flex items-center self-stretch shrink-0 py-2 px-2 -my-2 -ml-1 cursor-pointer select-none group/chk"
        onClick={(e) => {
          e.stopPropagation();
          onToggleSelect && onToggleSelect(product.id, e);
        }}
        title={isSelected ? 'Desmarcar' : 'Selecionar para card WhatsApp'}
      >
        <div className={`w-5 h-5 rounded-md border flex items-center justify-center transition-colors ${
          isSelected ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm' : 'border-zinc-300 bg-white group-hover/chk:border-emerald-500'
        }`}>
          {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
        </div>
      </div>
      <div 
        className="w-12 h-12 rounded-xl bg-[#f4f3ef] shrink-0 overflow-hidden cursor-pointer hover:opacity-85 transition-opacity"
        onClick={handleEditClick}
        title="Toque para editar produto"
      >
        <ProductAvatar product={product} size="md" />
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1 flex-wrap">
              {product.code && <span className="text-[10px] font-extrabold text-zinc-500 bg-[#f4f3ef] px-1.5 py-0.5 rounded shrink-0">{product.code}</span>}
              <button
                type="button"
                className="font-extrabold text-zinc-900 text-sm truncate text-left hover:text-amber-800 hover:underline cursor-pointer transition-colors focus:outline-none"
                onClick={handleEditClick}
                title="Toque para editar produto"
              >
                {product.name}
              </button>
              {product.isKit && (
                <span className="text-[10px] px-1.5 py-0.5 bg-amber-100 text-amber-900 border border-amber-300 rounded-md font-extrabold uppercase shrink-0">Kit</span>
              )}
              {product.hideFromCatalog && (
                <span className="text-[10px] px-1.5 py-0.5 bg-stone-200 text-zinc-700 rounded-md font-extrabold shrink-0">Fora do catálogo</span>
              )}
            </div>
            <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
              <span className="text-[11px] font-semibold text-zinc-500">{product.category}</span>
              {product.unit && <span className="text-[10px] px-1 bg-[#f4f3ef] text-zinc-600 font-bold rounded">{product.unit}</span>}
            </div>
            <div className="flex items-center gap-2 mt-1.5 flex-wrap">
              <StockBadge product={product} productById={productById} />
            </div>
          </div>
          <div 
            className="shrink-0 text-right cursor-pointer p-1 -m-1 rounded-xl active:bg-amber-50/80 transition-colors"
            onClick={(e) => {
              e.stopPropagation();
              onEditPrice(product);
            }}
            title="Toque para editar preços"
          >
            <p className="font-extrabold text-zinc-900 text-[15px] tabular-nums whitespace-nowrap">{formatCurrency(sellPrice)}{product.isWeighted ? '/kg' : ''}</p>
            {product.promoActive && product.promoPrice > 0 && (
              <span className="text-[11px] px-1.5 py-0.5 bg-amber-500 text-zinc-900 rounded-md font-extrabold whitespace-nowrap">
                Promo {formatCurrency(product.promoPrice)}
              </span>
            )}
            <p className="text-xs text-stone-600 font-semibold mt-0.5">Custo: {formatCurrency(product.buyPrice)}</p>
            {(() => {
              const tiers = [
                product.wholesalePrice > 0 && 'Atacado',
                product.boxPrice > 0 && 'Caixa',
                product.ifoodPrice > 0 && 'iFood',
              ].filter(Boolean);
              return tiers.length > 0 && <p className="text-[11px] font-bold text-zinc-500 mt-0.5">{tiers.join(' · ')}</p>;
            })()}
          </div>
        </div>
        <div className="flex gap-1.5 mt-2 justify-end">
          {onSharePrice && (
            <button
              type="button"
              className="flex h-9 w-9 rounded-[9px] items-center justify-center bg-emerald-50 text-emerald-700 active:bg-emerald-100 border border-emerald-200/60"
              onClick={(e) => { e.stopPropagation(); onSharePrice(product, e); }}
              title="Gerar print com preço para o WhatsApp"
              aria-label="Gerar print com preço para o WhatsApp"
            >
              <MessageCircle className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            className="flex h-9 w-9 rounded-[9px] items-center justify-center bg-amber-50 text-amber-700 active:bg-amber-100 border border-amber-200/60"
            onClick={(e) => { e.stopPropagation(); onEditPrice(product); }}
            title="Editar apenas preços"
            aria-label="Editar apenas preços"
          >
            <DollarSign className="h-4 w-4" />
          </button>
          <button
            type="button"
            className="flex h-9 w-9 rounded-[9px] items-center justify-center bg-[#f4f3ef] text-zinc-700 active:bg-[#e7e5df]"
            onClick={(e) => { e.stopPropagation(); onPrintA4(product); }}
            title="Cartaz de oferta A4"
            aria-label="Cartaz de oferta A4"
          >
            <ImageIcon className="h-4 w-4" />
          </button>
          <button
            type="button"
            className="flex h-9 w-9 rounded-[9px] items-center justify-center bg-[#f4f3ef] text-zinc-700 active:bg-[#e7e5df]"
            aria-label="Editar produto"
            title="Editar produto"
            onClick={handleEditClick}
          >
            <Edit className="h-4 w-4" />
          </button>
          <button
            type="button"
            className="flex h-9 w-9 rounded-[9px] items-center justify-center bg-red-50 text-red-700 active:bg-red-100"
            aria-label="Excluir produto"
            onClick={(e) => {
              e.stopPropagation();
              const user = getCurrentUser();
              const roles = getRoles();
              if (user) {
                const role = roles.find(r => r.id === user.roleId);
                if (role && !role.permissions.includes('editar_produto') && role.id !== 'admin' && role.id !== 'gerente') {
                  toast.error('Você não tem permissão para excluir produtos. Peça a um gerente.');
                  return;
                }
              }
              onDelete(product.id);
            }}
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
});

const ProductRowDesktop = React.memo(({
  product,
  productById,
  onEdit,
  onEditModal,
  onEditPrice,
  onDelete,
  onPrintA4,
  onSharePrice,
  isSelected,
  onToggleSelect,
  style
}: {
  product: Product,
  productById: Map<string, Product>,
  onEdit: (p: Product) => void,
  onEditModal?: (p: Product) => void,
  onEditPrice: (p: Product) => void,
  onDelete: (id: string) => void,
  onPrintA4: (p: Product) => void,
  onSharePrice?: (p: Product, e: React.MouseEvent) => void,
  isSelected?: boolean,
  onToggleSelect?: (id: string, e: React.MouseEvent) => void,
  style?: React.CSSProperties
}) => {
  const sellPrice = product.isWeighted ? (product.pricePerKg || product.sellPrice) : product.sellPrice;

  const handleEditClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    const user = getCurrentUser();
    const roles = getRoles();
    if (user) {
      const role = roles.find(r => r.id === user.roleId);
      if (role && !role.permissions.includes('editar_produto') && role.id !== 'admin' && role.id !== 'gerente') {
        toast.error('Você não tem permissão para editar produtos. Peça a um gerente.');
        return;
      }
    }
    if (onEditModal) {
      onEditModal(product);
    } else {
      onEdit(product);
    }
  };

  return (
    <div
      className={`grid grid-cols-[56px_1fr_150px_84px] lg:grid-cols-[56px_minmax(170px,2.2fr)_1fr_1fr_1.3fr_110px] xl:grid-cols-[0.6fr_2.6fr_1.2fr_0.9fr_1.9fr_0.9fr_1.4fr_128px] gap-2 lg:gap-3 items-center px-3 lg:px-5 py-2.5 transition-colors group border-b border-[#f0eee9] ${
        isSelected ? 'bg-emerald-50/70 hover:bg-emerald-50' : 'hover:bg-[#faf9f6]'
      }`}
      style={style}
    >
      {/* CÓD + CHECKBOX - Área de clique expandida e isolada */}
      <div 
        className="flex items-center gap-1.5 h-full py-2 -my-2 pr-1 cursor-pointer select-none group/chk"
        onClick={(e) => {
          e.stopPropagation();
          onToggleSelect && onToggleSelect(product.id, e);
        }}
        title={isSelected ? 'Desmarcar' : 'Selecionar para card WhatsApp'}
      >
        <div 
          className={`w-5 h-5 rounded-md border flex items-center justify-center transition-colors shrink-0 ${
            isSelected ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm' : 'border-zinc-300 bg-white group-hover/chk:border-emerald-500 hover:border-emerald-500'
          }`}
        >
          {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
        </div>
        <span className="text-[13px] font-bold tabular-nums text-zinc-500 group-hover/chk:text-zinc-800">
          {product.code || '-'}
        </span>
      </div>

      {/* PRODUTO */}
      <div className="min-w-0">
        <div className="flex items-center gap-3">
          <div 
            className="w-10 h-10 lg:w-11 lg:h-11 rounded-xl bg-[#f4f3ef] shrink-0 overflow-hidden cursor-pointer hover:opacity-85 transition-opacity"
            onClick={handleEditClick}
            title="Clique para editar produto"
          >
            <ProductAvatar product={product} size="sm" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <button
                type="button"
                className="font-extrabold text-zinc-900 text-sm truncate text-left hover:text-amber-800 hover:underline cursor-pointer transition-colors focus:outline-none"
                onClick={handleEditClick}
                title="Clique para editar produto"
              >
                {product.name}
              </button>
              {product.isKit && (
                <span className="text-[10px] px-1.5 py-0.5 bg-amber-100 text-amber-900 border border-amber-300 rounded-md font-extrabold uppercase shrink-0">Kit</span>
              )}
              {product.hideFromCatalog && (
                <span className="text-[10px] px-1.5 py-0.5 bg-stone-200 text-zinc-700 rounded-md font-extrabold shrink-0" title="Não aparece no catálogo online">Fora do catálogo</span>
              )}
            </div>
            {/* Categoria + Unidade inline (hidden on xl, shown on compact) */}
            <div className="xl:hidden flex items-center gap-1.5 mt-0.5 flex-wrap">
              {product.category && <span className="text-[11px] font-semibold text-zinc-500 truncate">{product.category}</span>}
              {product.unit && <span className="text-[10px] px-1.5 bg-[#f4f3ef] text-zinc-600 font-bold rounded">{product.unit}</span>}
            </div>
            {/* Stock inline (hidden on lg) */}
            <div className="lg:hidden mt-1">
              <StockBadge product={product} productById={productById} />
            </div>
          </div>
        </div>
      </div>

      {/* CATEGORIA (xl only) */}
      <div className="hidden xl:block min-w-0">
        <p className="text-[13px] font-semibold text-zinc-700 truncate">{product.category || '-'}</p>
      </div>

      {/* EMBALAGEM (lg only) */}
      <div className="hidden lg:flex items-center">
        <span className="text-xs px-2 py-0.5 bg-[#f4f3ef] text-zinc-700 rounded-[7px] font-extrabold whitespace-nowrap">
          {product.boxQuantity && product.boxQuantity > 1
            ? `${(() => { const t = product.boxType ? product.boxType.replace(/\s*\d+\s*$/g, '').trim().toLowerCase() : 'cx'; return t.charAt(0).toUpperCase() + t.slice(1); })()} ${product.boxQuantity}`
            : 'UN'}
        </span>
      </div>

      {/* ESTOQUE (lg only) */}
      <div className="hidden lg:block">
        <StockBadge product={product} productById={productById} />
      </div>

      {/* CUSTO (xl only) */}
      <div className="hidden xl:block">
        <span className="text-[13px] text-stone-600 font-bold tabular-nums whitespace-nowrap">{formatCurrency(product.buyPrice)}</span>
      </div>

      {/* PREÇO */}
      <div 
        className="min-w-0 p-1.5 -m-1.5 rounded-xl hover:bg-amber-50/80 transition-all cursor-pointer group/price relative"
        onClick={(e) => {
          e.stopPropagation();
          onEditPrice(product);
        }}
        title="Clique para editar apenas os preços"
      >
        <div className="flex flex-col gap-0.5">
          {/* Em telas menores (sm–xl) não tem coluna Custo separada, então mostra aqui */}
          <p className="xl:hidden text-xs text-stone-600 font-semibold">Custo: {formatCurrency(product.buyPrice)}</p>
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="font-extrabold text-zinc-900 text-[15px] tabular-nums whitespace-nowrap group-hover/price:text-amber-800 transition-colors">
              {formatCurrency(sellPrice)}{product.isWeighted ? '/kg' : ''}
            </span>
            {product.promoActive && product.promoPrice > 0 && (
              <span className="text-[11px] px-1.5 py-0.5 bg-amber-500 text-zinc-900 rounded-md font-extrabold whitespace-nowrap">
                Promo {formatCurrency(product.promoPrice)}
              </span>
            )}
          </div>
          {(() => {
            const tiers = [
              product.wholesalePrice > 0 && 'Atacado',
              product.atacarejoPrice > 0 && 'Atacarejo',
              product.boxPrice > 0 && 'Caixa',
              product.ifoodPrice > 0 && `iFood ${formatCurrency(product.ifoodPrice)}`,
            ].filter(Boolean);
            return tiers.length > 0 && (
              <span className="text-[11px] font-bold text-zinc-500 truncate">{tiers.join(' · ')}</span>
            );
          })()}
        </div>
      </div>

      {/* AÇÕES — Cartaz de Oferta some abaixo de lg: coluna de ações
          nessa faixa (grid compacto, 72px→84px) já fica no limite só com
          Editar/Excluir; 3 botões de 36px não cabiam de jeito nenhum. */}
      <div className="flex justify-end gap-1">
        {onSharePrice && (
          <button
            type="button"
            className="flex h-[34px] w-[34px] rounded-[9px] items-center justify-center bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200/60 transition-colors"
            title="Gerar print com foto e preço para WhatsApp"
            aria-label="Gerar print com foto e preço para WhatsApp"
            onClick={(e) => {
              e.stopPropagation();
              onSharePrice(product, e);
            }}
          >
            <MessageCircle className="h-4 w-4" />
          </button>
        )}
        <button
          type="button"
          className="flex h-[34px] w-[34px] rounded-[9px] items-center justify-center bg-amber-50 text-amber-700 hover:bg-amber-100 border border-amber-200/60 transition-colors"
          title="Editar apenas preços"
          aria-label="Editar apenas preços"
          onClick={(e) => {
            e.stopPropagation();
            onEditPrice(product);
          }}
        >
          <DollarSign className="h-4 w-4" />
        </button>
        <button
          type="button"
          className="hidden lg:flex h-[34px] w-[34px] rounded-[9px] items-center justify-center bg-[#f4f3ef] text-zinc-700 hover:bg-[#e7e5df] transition-colors"
          onClick={(e) => { e.stopPropagation(); onPrintA4(product); }}
          title="Cartaz de oferta A4"
          aria-label="Cartaz de oferta A4"
        >
          <ImageIcon className="h-4 w-4" />
        </button>
        <button
          type="button"
          className="flex h-[34px] w-[34px] rounded-[9px] items-center justify-center bg-[#f4f3ef] text-zinc-700 hover:bg-[#e7e5df] transition-colors"
          title="Editar produto"
          aria-label="Editar produto"
          onClick={handleEditClick}
        >
          <Edit className="h-4 w-4" />
        </button>
        <button
          type="button"
          className="flex h-[34px] w-[34px] rounded-[9px] items-center justify-center bg-red-50 text-red-700 hover:bg-red-100 transition-colors"
          title="Excluir produto"
          aria-label="Excluir produto"
          onClick={(e) => {
            e.stopPropagation();
            const user = getCurrentUser();
            const roles = getRoles();
            if (user) {
              const role = roles.find(r => r.id === user.roleId);
              if (role && !role.permissions.includes('editar_produto') && role.id !== 'admin' && role.id !== 'gerente') {
                toast.error('Você não tem permissão para excluir produtos. Peça a um gerente.');
                return;
              }
            }
            onDelete(product.id);
          }}
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
});
// --- fim dos helpers ---

export default function Products() {
  const location = useLocation();
  const navigate = useNavigate();
  const productDetailCacheRef = useRef<Map<string, Product>>(new Map());

  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.innerWidth < 640);
  const [products, setProducts] = useState<Product[]>(() => getProducts());
  const [categories, setCategories] = useState<Category[]>(() => getCategories().sort((a, b) => a.name.localeCompare(b.name)));
  const [units, setUnits] = useState<Unit[]>(() => getUnits());
  const [syncReady, setSyncReady] = useState(isInitialSyncComplete());
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('Todos');
  const [filterPromo, setFilterPromo] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [quickPriceProduct, setQuickPriceProduct] = useState<Product | null>(null);
  const [selectedProductIds, setSelectedProductIds] = useState<Set<string>>(new Set());
  const [isShareCardModalOpen, setIsShareCardModalOpen] = useState(false);
  const [productsForShareCard, setProductsForShareCard] = useState<Product[]>([]);
  const [productToDelete, setProductToDelete] = useState<string | null>(null);
  const [pendingAuthAction, setPendingAuthAction] = useState<
    { type: 'deleteProduct'; id: string } |
    { type: 'deleteCategory'; id: string } |
    { type: 'deleteUnit'; id: string } |
    null
  >(null);
  const [currentProduct, setCurrentProduct] = useState<Partial<Product>>({});
  const [companySettings, setCompanySettings] = useState<CompanySettings>(getCompanySettings());

  // Temporary state for formatted inputs
  const [buyPriceInput, setBuyPriceInput] = useState('');
  const [sellPriceInput, setSellPriceInput] = useState('');
  const [wholesalePriceInput, setWholesalePriceInput] = useState('');
  const [atacarejoPriceInput, setAtacarejoPriceInput] = useState('');
  const [atacarejoMinQtyInput, setAtacarejoMinQtyInput] = useState('');
  const [wholesaleMinQtyInput, setWholesaleMinQtyInput] = useState('');
  const [boxPriceInput, setBoxPriceInput] = useState('');
  const [repricePriceInput, setRepricePriceInput] = useState('');
  const [kitPriceInput, setKitPriceInput] = useState('');
  const [ifoodPriceInput, setIfoodPriceInput] = useState('');
  const [promoPriceInput, setPromoPriceInput] = useState('');
  const [promoActive, setPromoActive] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [purchaseHistoryDirty, setPurchaseHistoryDirty] = useState(false);
  const [showBulkStockModal, setShowBulkStockModal] = useState(false);
  const [bulkStockInput, setBulkStockInput] = useState('');
  const [isApplyingBulkStock, setIsApplyingBulkStock] = useState(false);
  const [isDisablingPromotions, setIsDisablingPromotions] = useState(false);
  const [activeTab, setActiveTab] = useState<'produtos' | 'categorias' | 'unidades' | 'embalagens'>('produtos');

  // --- Global packages state ---
  type GlobalPkg = { id: string; label: string; qty: number };
  const parseGlobalPkgs = (json?: string | null): GlobalPkg[] => {
    try { if (json) return JSON.parse(json); } catch {}
    return [
      { id: 'un',    label: 'Unidade', qty: 1  },
      { id: 'fardo', label: 'Fardo',   qty: 6  },
      { id: 'caixa', label: 'Caixa',   qty: 24 },
    ];
  };
  const [globalPkgs, setGlobalPkgs] = useState<GlobalPkg[]>(() =>
    parseGlobalPkgs(getCompanySettings().packagesGlobalConfig)
  );
  const [newPkgLabel, setNewPkgLabel] = useState('');
  const [newPkgQty, setNewPkgQty] = useState('6');
  const [editingPkgId, setEditingPkgId] = useState<string | null>(null);
  const [isApplyingPkgs, setIsApplyingPkgs] = useState(false);

  const [formTab, setFormTab] = useState<'dados' | 'precos' | 'kit'>('dados');
  const [descriptionInput, setDescriptionInput] = useState('');
  const imageInputRef = useRef<HTMLInputElement>(null);
  const [iframeEditId, setIframeEditId] = useState<string | null>(null);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [imageUrlError, setImageUrlError] = useState(false);
  const [compressProgress, setCompressProgress] = useState<{ current: number; total: number } | null>(null);
  const [imgSearch, setImgSearch] = useState<{ loading: boolean; results: { thumbnail: string; image: string; title: string }[] }>({ loading: false, results: [] });

  // onChange: apenas atualiza o estado — sem chamada ao servidor
  const handleImageUrlInput = (raw: string) => {
    setCurrentProduct(prev => ({ ...prev, imageUrl: raw }));
    setImageUrlError(false);
  };

  // onBlur: baixa qualquer URL http no servidor para evitar hotlink/CORS
  const handleImageUrlChange = async (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed.startsWith('http')) return;
    setIsUploadingImage(true);
    try {
      const res = await apiFetch(`/api/resolve-image-url?url=${encodeURIComponent(trimmed)}`);
      if (res.ok) {
        const { url } = await res.json();
        if (url) setCurrentProduct(prev => ({ ...prev, imageUrl: url }));
      }
    } catch { /* mantém URL original, deixa o browser tentar */ }
    finally { setIsUploadingImage(false); }
  };

  const searchImages = async (query: string) => {
    if (!query.trim()) return;
    setImgSearch({ loading: true, results: [] });
    try {
      const res = await apiFetch(`/api/image-search?q=${encodeURIComponent(query)}`);
      const data = res.ok ? await res.json() : { results: [] };
      setImgSearch({ loading: false, results: data.results || [] });
    } catch {
      setImgSearch({ loading: false, results: [] });
    }
  };

  // Quando o browser falha ao carregar a imagem já resolvida
  const handleImageError = () => {
    setImageUrlError(true);
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploadingImage(true);
    const reader = new FileReader();
    reader.onload = (ev) => {
      const src = ev.target?.result as string;
      const img = new Image();
      img.onload = async () => {
        const MAX = 800;
        const scale = Math.min(1, MAX / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        try {
          const res = await apiFetch('/api/upload-image', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ image: dataUrl }),
          });
          if (res.ok) {
            const { url } = await res.json();
            setCurrentProduct(prev => ({ ...prev, imageUrl: url }));
          } else {
            setCurrentProduct(prev => ({ ...prev, imageUrl: dataUrl }));
          }
        } catch {
          setCurrentProduct(prev => ({ ...prev, imageUrl: dataUrl }));
        } finally {
          setIsUploadingImage(false);
        }
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleBulkCompress = async () => {
    const toCompress = products.filter(p => p.imageUrl?.startsWith('data:image/'));
    if (toCompress.length === 0) return;
    setCompressProgress({ current: 0, total: toCompress.length });
    const compressed: { id: string; imageUrl: string }[] = [];
    for (let i = 0; i < toCompress.length; i++) {
      setCompressProgress({ current: i + 1, total: toCompress.length });
      const imageUrl = await compressImageDataUrl(toCompress[i].imageUrl!);
      compressed.push({ id: toCompress[i].id, imageUrl });
    }
    try {
      // Envia em lotes de 50 para evitar payload único muito grande
      for (let i = 0; i < compressed.length; i += 50) {
        const batch = compressed.slice(i, i + 50);
        await apiFetch('/api/admin/compress-images', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(batch),
        });
      }
      toast.success(`${compressed.length} imagens comprimidas!`);
      await ensureProductImagesLoaded(true);
    } catch {
      toast.error('Erro ao salvar imagens comprimidas.');
    } finally {
      setCompressProgress(null);
    }
  };

  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategoryDesc, setNewCategoryDesc] = useState('');
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);

  const [newUnitName, setNewUnitName] = useState('');
  const [newUnitAbbr, setNewUnitAbbr] = useState('');
  const [editingUnitId, setEditingUnitId] = useState<string | null>(null);

  const handlePrintA4 = (product: Product) => {
    printOfferA4({
      name: product.name,
      sellPrice: product.promoActive && product.promoPrice ? product.promoPrice : product.sellPrice,
      unit: product.unit,
      imageUrl: product.imageUrl
    });
  };

  // Cost Calculator State
  const [showCostCalc, setShowCostCalc] = useState(false);
  const [showMarginCalc, setShowMarginCalc] = useState(false);
  const [showIFoodCalc, setShowIFoodCalc] = useState(false);
  const [marginRetail, setMarginRetail] = useState('13,38');
  const [marginWholesale, setMarginWholesale] = useState('10,03');
  const [calcQty, setCalcQty] = useState('');
  const [calcTotal, setCalcTotal] = useState('');
  const [calcSupplier, setCalcSupplier] = useState('');
  const [calcDate, setCalcDate] = useState(new Date().toISOString().split('T')[0]);
  const [calcNumBoxes, setCalcNumBoxes] = useState('');
  const [calcQtyPerBox, setCalcQtyPerBox] = useState('');
  const [calcUnitType, setCalcUnitType] = useState<string>('UND');

  // Entry-by-package state (info tab)
  const [infoEntryType, setInfoEntryType] = useState<'unidade' | 'fardo' | 'caixa'>('fardo');
  const [infoEntryQty, setInfoEntryQty] = useState('1');
  const [infoEntryUnitsPerPkg, setInfoEntryUnitsPerPkg] = useState('');
  const [infoEntryTotalCost, setInfoEntryTotalCost] = useState('');
  const [infoEntrySupplier, setInfoEntrySupplier] = useState('');
  const [infoEntryDate, setInfoEntryDate] = useState(new Date().toISOString().split('T')[0]);

  // Kit State
  const [isKit, setIsKit] = useState(false);
  const [kitItems, setKitItems] = useState<{ productId: string; quantity: number }[]>([]);
  const [kitSearch, setKitSearch] = useState('');

  const averageCost = useMemo(() => {
    if (!currentProduct.purchaseHistory || currentProduct.purchaseHistory.length === 0) return null;
    const total = currentProduct.purchaseHistory.reduce((acc, rec) => acc + rec.unitCost, 0);
    return total / currentProduct.purchaseHistory.length;
  }, [currentProduct.purchaseHistory]);

  const priceLabels = useMemo(() => ({
    retailSection: companySettings.retailSectionLabel || 'Varejo',
    wholesaleSection: companySettings.wholesaleSectionLabel || 'Atacado',
    cost: companySettings.costPriceLabel || 'Preço de Custo Varejo',
    retail: companySettings.retailPriceLabel || 'Preço Unitário Varejo',
    wholesale: companySettings.wholesalePriceLabel || 'Preço Unitário Atacado',
    atacarejo: companySettings.atacarejoPriceLabel || 'Preço Atacarejo',
  }), [companySettings]);

  const formatAtacarejoReference = (minQty?: number, boxQuantity?: number, boxType?: 'fardo' | 'caixa' | 'maço') => {
    const units = Number(minQty || 0);
    const packUnits = Number(boxQuantity || 0);

    if (units <= 0) return '';
    if (packUnits <= 1) return `${units} unidades`;

    const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
    const divisor = gcd(units, packUnits);
    const reducedNum = units / divisor;
    const reducedDen = packUnits / divisor;
    const packLabel = boxType === 'caixa' ? 'caixa' : boxType === 'maço' ? 'maço' : 'fardo';

    if (units === packUnits) {
      return `${units} un = 1 ${packLabel}`;
    }

    return `${units} un = ${reducedNum}/${reducedDen} ${packLabel}`;
  };

  const applyCostCalc = () => {
    let totalUnits = parseFloat(calcQty);
    
    // If using bulk calculation
    if (calcQty && calcQtyPerBox) {
      totalUnits = parseFloat(calcQty) * parseFloat(calcQtyPerBox);
    }

    const totalValue = parseCurrency(calcTotal);
    
    if (totalUnits > 0 && totalValue >= 0) {
      const unitCost = totalValue / totalUnits;
      setBuyPriceInput(unitCost.toFixed(2).replace('.', ','));
      
      // Add to purchase history
      const newRecord = {
        id: Date.now().toString(),
        date: calcDate,
        supplier: calcSupplier || 'Fornecedor não informado',
        quantity: totalUnits,
        purchaseQty: parseFloat(calcQty),
        unitType: calcUnitType,
        totalValue: totalValue,
        unitCost: unitCost
      };

      const updatedHistory = [newRecord, ...(currentProduct.purchaseHistory || [])];
      
      // Criar objeto de atualização do produto
      const updatedProduct = {
        ...currentProduct,
        stock: (currentProduct.stock || 0) + totalUnits,
        purchaseHistory: updatedHistory
      };

      // Se o usuário informou uma quantidade por fardo maior que 1 e o produto ainda não tem isso definido
      // (ou está definido como 1), atualizamos o cadastro do produto automaticamente.
      if (calcQtyPerBox && parseInt(calcQtyPerBox) > 1 && (!currentProduct.boxQuantity || currentProduct.boxQuantity <= 1)) {
        updatedProduct.boxQuantity = parseInt(calcQtyPerBox);
      }

      setCurrentProduct(updatedProduct);
      setPurchaseHistoryDirty(true);

      setShowCostCalc(false);
      setCalcQty('');
      setCalcTotal('');
      setCalcNumBoxes('');
      setCalcQtyPerBox('');
      setCalcSupplier('');
    }
  };

  const handleInfoStockEntry = () => {
    const qty = parseFloat(infoEntryQty) || 0;
    const unitsPerPkg = infoEntryType === 'unidade' ? 1 : (parseFloat(infoEntryUnitsPerPkg) || 0);
    const totalUnits = infoEntryType === 'unidade' ? qty : qty * unitsPerPkg;
    const totalCost = parseCurrency(infoEntryTotalCost);
    if (totalUnits <= 0 || totalCost <= 0) return;
    const unitCost = totalCost / totalUnits;
    const newRecord = {
      id: Date.now().toString(),
      date: infoEntryDate,
      supplier: infoEntrySupplier || 'Fornecedor não informado',
      quantity: totalUnits,
      purchaseQty: qty,
      unitType: infoEntryType === 'unidade' ? 'UND' : infoEntryType.toUpperCase(),
      totalValue: totalCost,
      unitCost
    };
    setCurrentProduct(prev => ({
      ...prev,
      stock: (prev.stock || 0) + totalUnits,
      purchaseHistory: [newRecord, ...(prev.purchaseHistory || [])]
    }));
    setPurchaseHistoryDirty(true);
    setBuyPriceInput(unitCost.toFixed(2).replace('.', ','));
    setInfoEntryQty('1');
    setInfoEntryTotalCost('');
    setInfoEntrySupplier('');
    toast.success(`+${totalUnits} unidades adicionadas ao estoque. Custo unitário: ${formatCurrency(unitCost)}`);
  };

  const deletePurchaseHistory = (recordId: string) => {
    if (!currentProduct.purchaseHistory) return;
    const updatedHistory = currentProduct.purchaseHistory.filter(r => r.id !== recordId);
    setCurrentProduct({
      ...currentProduct,
      purchaseHistory: updatedHistory
    });
    setPurchaseHistoryDirty(true);
  };

  const applyMarginCalc = () => {
    const cost = parseCurrency(buyPriceInput);
    if (cost > 0) {
      const retailMargin = parseFloat(marginRetail.replace(',', '.')) || 0;
      const wholesaleMargin = parseFloat(marginWholesale.replace(',', '.')) || 0;
      
      const suggestedRetail = cost * (1 + retailMargin / 100);
      const suggestedWholesale = cost * (1 + wholesaleMargin / 100);
      
      setSellPriceInput(suggestedRetail.toFixed(2).replace('.', ','));
      setWholesalePriceInput(suggestedWholesale.toFixed(2).replace('.', ','));
      
      // Busca a quantidade do input ou do estado
      const bQty = currentProduct.boxQuantity || 1;

      if (bQty > 1) {
        setBoxPriceInput((suggestedRetail * bQty).toFixed(2).replace('.', ','));
      }

      setShowMarginCalc(false);
    } else {
      toast.warning("Informe o preço de custo primeiro para calcular a margem.");
    }
  };

  const getMarginPreviews = () => {
    const cost = parseCurrency(buyPriceInput);
    if (cost <= 0) return null;

    const rMargin = parseFloat(marginRetail.replace(',', '.')) || 0;
    const wMargin = parseFloat(marginWholesale.replace(',', '.')) || 0;
    
    const retail = cost * (1 + rMargin / 100);
    const wholesale = cost * (1 + wMargin / 100);
    const box = currentProduct.boxQuantity && currentProduct.boxQuantity > 1 ? retail * currentProduct.boxQuantity : 0;
    const wholesaleBox = currentProduct.boxQuantity && currentProduct.boxQuantity > 1 ? wholesale * currentProduct.boxQuantity : 0;

    return { retail, wholesale, box, wholesaleBox };
  };

  const previews = useMemo(() => getMarginPreviews(), [buyPriceInput, marginRetail, marginWholesale, currentProduct.boxQuantity]);

  // Plano Entrega iFood: comissão 23% + taxa de pagamento 3,5% = 26,5% total
  const IFOOD_COMMISSION = 0.23;
  const IFOOD_PAYMENT = 0.035;
  const IFOOD_TOTAL = IFOOD_COMMISSION + IFOOD_PAYMENT; // 0.265

  const applyIFoodCalc = () => {
    const basePrice = parseCurrency(sellPriceInput) || parseCurrency(buyPriceInput);
    if (basePrice > 0) {
      const suggested = basePrice / (1 - IFOOD_TOTAL);
      const formatted = formatCurrencyInput((suggested * 100).toFixed(0));
      setIfoodPriceInput(formatted);
      setCurrentProduct(prev => ({ ...prev, ifoodPrice: parseCurrency(formatted), ifoodCommission: 26.5 }));
      setShowIFoodCalc(false);
    } else {
      toast.warning("Informe o preço de venda ou de custo primeiro.");
    }
  };

  const getIFoodPreview = () => {
    const cost = parseCurrency(buyPriceInput);
    const basePrice = parseCurrency(sellPriceInput) || cost;
    if (basePrice <= 0) return null;

    // Se o usuário já digitou um preço iFood, usa ele; senão sugere
    const typed = parseCurrency(ifoodPriceInput);
    const suggested = basePrice / (1 - IFOOD_TOTAL);
    const target = typed > 0 ? typed : suggested;

    const commission = target * IFOOD_COMMISSION;
    const paymentFee = target * IFOOD_PAYMENT;
    const netValue = target - commission - paymentFee;
    const profit = netValue - cost;
    const margin = cost > 0 ? (profit / target) * 100 : 0;

    return { suggested, target, commission, paymentFee, netValue, profit, margin, isTyped: typed > 0 };
  };

  const ifoodPreview = useMemo(() => getIFoodPreview(), [sellPriceInput, buyPriceInput, ifoodPriceInput]);

  const getMarginFeedback = (sellInput: string, costOverride?: number) => {
    const cost = costOverride ?? parseCurrency(buyPriceInput);
    if (!cost || cost <= 0) return null;
    const sell = parseCurrency(sellInput);
    if (!sell || sell <= 0) return null;
    const profit = Math.round((sell - cost) * 100) / 100;
    const margin = (profit / sell) * 100;
    return (
      <div className="flex gap-2 items-center text-[11px] font-medium mt-1.5 px-1 pb-1">
        <span className="text-gray-500">Lucro:</span>
        <span className={profit >= 0 ? "text-green-600 font-bold" : "text-mr-red font-bold"}>
          {formatCurrency(profit)}
        </span>
        {profit > 0 && (
          <span className="text-gray-400 bg-gray-100 px-1.5 py-0.5 rounded-md">
            ~{margin.toFixed(0)}% margem
          </span>
        )}
      </div>
    );
  };



  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 640);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    const handler = (e: MessageEvent) => {
      if (e.data?.type === 'productForm:done') setIframeEditId(null);
      if (e.data?.type === 'session:expired') {
        setIframeEditId(null);
        window.dispatchEvent(new CustomEvent('session:expired'));
      }
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, []);

  useEffect(() => {
    setProducts(getProducts());
    setCategories(getCategories().sort((a, b) => a.name.localeCompare(b.name)));
    setUnits(getUnits());
    setCompanySettings(getCompanySettings());
  }, []);

  useEffect(() => {
    const tab = new URLSearchParams(location.search).get('tab');
    if (tab === 'categorias' || tab === 'unidades' || tab === 'embalagens') {
      setActiveTab(tab);
    } else {
      setActiveTab('produtos');
    }
  }, [location.search]);

  const changeTab = (tab: 'produtos' | 'categorias' | 'unidades' | 'embalagens') => {
    setActiveTab(tab);
    navigate(`/painel/produtos${tab === 'produtos' ? '' : `?tab=${tab}`}`, { replace: true });
  };

  const deferredSearch = useDeferredValue(search);
  const productById = useMemo(() => new Map(products.map(p => [p.id, p] as const)), [products]);
  const uncompressedCount = useMemo(
    () => products.filter(p => p.imageUrl?.startsWith('data:image/')).length,
    [products]
  );

  const syncEvents = useMemo(() => ['productsUpdated', 'categoriesUpdated', 'unitsUpdated', 'settingsUpdated'], []);
  useDataSync(syncEvents, useCallback(() => {
    setCompanySettings(prev => {
      const next = getCompanySettings();
      if (prev === next) return prev;
      if (
        prev.name === next.name &&
        prev.logoUrl === next.logoUrl &&
        prev.subtitle === next.subtitle &&
        prev.packagesGlobalConfig === next.packagesGlobalConfig
      ) return prev;
      return next;
    });

    setGlobalPkgs(parseGlobalPkgs(getCompanySettings().packagesGlobalConfig));

    // Só atualiza a lista se o usuário não estiver com a janela de edição aberta
    if (!isEditing) {
      setProducts(prev => {
        const next = getProducts();
        if (sameProductsSnapshot(prev, next)) return prev;
        return next;
      });
      
      setCategories(prev => {
        const next = getCategories().sort((a, b) => a.name.localeCompare(b.name));
        if (sameCategoriesSnapshot(prev, next)) return prev;
        return next;
      });
      
      setUnits(prev => {
        const next = getUnits();
        if (sameUnitsSnapshot(prev, next)) return prev;
        return next;
      });
    }
  }, [isEditing]));

  useEffect(() => {
    const onSync = () => setSyncReady(true);
    window.addEventListener('initialSyncComplete', onSync);
    return () => window.removeEventListener('initialSyncComplete', onSync);
  }, []);

  const handleBulkZeroStock = async () => {
    if (!window.confirm('Deseja zerar o estoque de TODOS os produtos que possuem exatamente 100 unidades?')) {
      return;
    }

    // Ajuste atômico por delta no servidor — nunca grava um valor absoluto
    // calculado a partir do cache local (evitava reverter estoque baixado
    // por vendas concorrentes em outros terminais).
    const changes = getProducts()
      .filter(p => p.stock === 100)
      .map(p => ({ productId: p.id, delta: -100, type: 'bulk_adjustment' as const, reason: 'Zerar estoque em massa (100un)' }));

    if (changes.length === 0) {
      toast.warning('Nenhum produto com exatamente 100 unidades encontrado.');
      return;
    }

    const result = await adjustProductStock(changes);
    if (result.ok) {
      setProducts(getProducts());
      toast.success('Operação concluída com sucesso!');
    } else {
      toast.error(result.error || 'Erro ao zerar estoque em massa.');
    }
  };

  const activePromoCount = useMemo(() => products.filter(p => p.promoActive).length, [products]);
  // Mesmo corte do selo "Baixo"/"Esgotado" da lista (kits ficam de fora).
  const lowStockCount = useMemo(() => products.filter(p => !p.isKit && p.stock < 10).length, [products]);

  const handleDisableAllPromotions = async () => {
    if (isDisablingPromotions) return;
    if (activePromoCount === 0) {
      toast.warning('Nenhum produto está em promoção no momento.');
      return;
    }
    if (!window.confirm(`Desativar a promoção de ${activePromoCount} produto(s)?`)) {
      return;
    }

    setIsDisablingPromotions(true);
    try {
      const result = await disableAllPromotions();
      if (result.ok) {
        setProducts(getProducts());
        toast.success(`Promoção desativada em ${result.count ?? activePromoCount} produto(s).`);
      } else {
        toast.error(result.error || 'Erro ao desativar promoções em massa.');
      }
    } finally {
      setIsDisablingPromotions(false);
    }
  };

  const handleOpenBulkStockModal = () => {
    const user = getCurrentUser();
    const roles = getRoles();
    if (user) {
      const role = roles.find(r => r.id === user.roleId);
      if (role && !role.permissions.includes('editar_produto') && role.id !== 'admin' && role.id !== 'gerente') {
        toast.error('Você não tem permissão para alterar estoques em massa. Peça a um gerente.');
        return;
      }
    }

    setBulkStockInput('');
    setShowBulkStockModal(true);
  };

  const handleApplyBulkStock = async () => {
    if (isApplyingBulkStock) return;

    const amount = parseFloat((bulkStockInput || '').replace(',', '.'));
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.warning('Digite uma quantidade válida maior que zero.');
      return;
    }

    setIsApplyingBulkStock(true);
    try {
      // Ajuste atômico por delta — cada produto soma `amount` sobre o valor
      // real do banco no momento da escrita, não sobre o cache do navegador.
      const changes = getProducts().map(p => ({
        productId: p.id, delta: amount, type: 'bulk_adjustment' as const,
        reason: `Soma em massa: +${amount}`,
      }));
      const result = await adjustProductStock(changes);
      if (!result.ok) {
        toast.error(result.error || 'Erro ao somar estoque em massa.');
        return;
      }
      setProducts(getProducts());
      setShowBulkStockModal(false);
      setBulkStockInput('');
      toast.success(`Estoque somado com sucesso. Foram adicionados ${amount} ao estoque atual de todos os produtos.`);
    } finally {
      setIsApplyingBulkStock(false);
    }
  };

  const handleEdit = (product: Product) => {
    setImageUrlError(false);
    setCurrentProduct(product);
    setPurchaseHistoryDirty(false);
    // purchaseHistory não vem na listagem — busca sob demanda (com cache de sessão para re-edição rápida)
    const cached = productDetailCacheRef.current.get(product.id);
    if (cached) {
      setCurrentProduct(prev => prev.id === product.id ? { ...prev, purchaseHistory: cached.purchaseHistory || [] } : prev);
    } else {
      apiFetch(`/api/products/${product.id}`)
        .then(r => r.ok ? r.json() : null)
        .then(full => {
          if (!full) return;
          productDetailCacheRef.current.set(product.id, full);
          setCurrentProduct(prev => {
            if (prev.id !== product.id) return prev;
            return { ...prev, purchaseHistory: full.purchaseHistory || [] };
          });
        })
        .catch(err => console.warn('Falha ao buscar histórico do produto:', err));
    }
    setBuyPriceInput(formatCurrency(product.buyPrice).replace('R$', '').trim());
    setSellPriceInput(formatCurrency(product.isWeighted ? (product.pricePerKg || product.sellPrice) : product.sellPrice).replace('R$', '').trim());
    setWholesalePriceInput(formatCurrency(product.wholesalePrice || 0).replace('R$', '').trim());
    setAtacarejoPriceInput(formatCurrency(product.atacarejoPrice || 0).replace('R$', '').trim());
    setAtacarejoMinQtyInput((product.atacarejoMinQty || 0) > 0 ? String(product.atacarejoMinQty) : '');
    setWholesaleMinQtyInput((product.wholesaleMinQty || 0) > 0 ? String(product.wholesaleMinQty) : '');
    const consolidatedBoxPrice = (product.boxPrice && product.boxPrice > 0) ? product.boxPrice : (product.wholesaleBoxPrice || 0);
    setBoxPriceInput(consolidatedBoxPrice > 0 ? consolidatedBoxPrice.toFixed(2).replace('.', ',') : '');
    setRepricePriceInput(product.repricePrice != null && product.repricePrice > 0 ? product.repricePrice.toFixed(2).replace('.', ',') : '');
    setKitPriceInput(formatCurrency(product.kitPrice || 0).replace('R$', '').trim());
    setIfoodPriceInput(formatCurrency(product.ifoodPrice || 0).replace('R$', '').trim());
    setPromoPriceInput(product.promoPrice != null ? product.promoPrice.toFixed(2).replace('.', ',') : '');
    setPromoActive(!!product.promoActive);
    setIsKit(!!product.isKit);
    setKitItems([...(product.kitItems || [])]);
    setDescriptionInput(product.description || '');
    setFormTab('dados');
    setInfoEntryType('fardo');
    setInfoEntryQty('1');
    setInfoEntryUnitsPerPkg(product.boxQuantity ? String(product.boxQuantity) : '');
    setInfoEntryTotalCost('');
    setInfoEntrySupplier('');
    setInfoEntryDate(new Date().toISOString().split('T')[0]);
    setIsEditing(true);
  };

  const handleAddNew = () => {
    setImageUrlError(false);
    setCurrentProduct({ id: '', name: '', category: '', buyPrice: 0, sellPrice: 0, stock: 0, isWeighted: false, pricePerKg: 0, packageWeightGrams: 0, packagesConfig: JSON.stringify([{id:'un',label:'Unidade',qty:1,editable:false},{id:'fardo',label:'Fardo',qty:6,editable:true},{id:'caixa',label:'Caixa',qty:24,editable:true}]) });
    setPurchaseHistoryDirty(false);
    setBuyPriceInput('');
    setSellPriceInput('');
    setWholesalePriceInput('');
    setAtacarejoPriceInput('');
    setAtacarejoMinQtyInput('');
    setWholesaleMinQtyInput('');
    setBoxPriceInput('');
    setRepricePriceInput('');
    setKitPriceInput('');
    setIfoodPriceInput('');
    setPromoPriceInput('');
    setPromoActive(false);
    setIsKit(false);
    setKitItems([]);
    setDescriptionInput('');
    setFormTab('dados');
    setInfoEntryType('fardo');
    setInfoEntryQty('1');
    setInfoEntryUnitsPerPkg('');
    setInfoEntryTotalCost('');
    setInfoEntrySupplier('');
    setInfoEntryDate(new Date().toISOString().split('T')[0]);
    setIsEditing(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    if (!buyPriceInput) {
      setFormTab('precos');
      toast.warning('Informe o preço de custo.');
      return;
    }
    if (!sellPriceInput) {
      setFormTab('precos');
      toast.warning('Informe o preço de venda.');
      return;
    }
    if (!currentProduct.name?.trim()) {
      setFormTab('dados');
      toast.warning('Informe o nome do produto.');
      return;
    }
    if (isKit && kitItems.length === 0) {
      setFormTab('kit');
      toast.warning('Adicione ao menos um produto ao kit antes de salvar.');
      return;
    }
    setIsSaving(true);

    const productToSave: Product = {
      ...currentProduct,
      name: currentProduct.name.trim(),
      description: descriptionInput.trim() || undefined,
      buyPrice: parseCurrency(buyPriceInput),
      sellPrice: currentProduct.isWeighted ? parseCurrency(sellPriceInput) : parseCurrency(sellPriceInput),
      pricePerKg: currentProduct.isWeighted ? parseCurrency(sellPriceInput) : 0,
      wholesalePrice: parseCurrency(wholesalePriceInput),
      atacarejoPrice: parseCurrency(atacarejoPriceInput),
      atacarejoMinQty: parseInt(atacarejoMinQtyInput) || 0,
      wholesaleMinQty: parseInt(wholesaleMinQtyInput) || 0,
      boxPrice: parseCurrency(boxPriceInput) || 0,
      wholesaleBoxPrice: 0,
      repricePrice: parseCurrency(repricePriceInput) || 0,
      boxType: currentProduct.boxType,
      kitPrice: parseCurrency(kitPriceInput),
      ifoodPrice: parseCurrency(ifoodPriceInput),
      ifoodCommission: 26.5,
      promoPrice: parseCurrency(promoPriceInput) || 0,
      promoActive: promoActive,
      isKit: isKit,
      kitItems: isKit ? kitItems : undefined,
      id: currentProduct.id || Date.now().toString(),
      category: currentProduct.category || '',
      stock: currentProduct.stock || 0,
    };

    if (!purchaseHistoryDirty) {
      delete (productToSave as any).purchaseHistory;
    }

    let finalProduct: Product;
    if (productToSave.id && products.some(p => p.id === productToSave.id)) {
      finalProduct = productToSave as Product;
    } else {
      const maxCode = products.reduce((max, p) => Math.max(max, p.code || 0), 0);
      finalProduct = { ...productToSave, id: productToSave.id || Date.now().toString(), code: maxCode + 1 } as Product;
    }

    const isExisting = products.some(p => p.id === finalProduct.id);

    // Estoque: se estiver editando, aplica a DIFERENÇA (delta) atomicamente no
    // servidor antes de salvar o resto do produto — nunca grava o valor
    // acumulado no formulário (entrada por embalagem + correção manual) como
    // absoluto. `products` é o state sincronizado por socket/polling — mais
    // fresco que o snapshot que o formulário carregou ao abrir.
    if (isExisting) {
      const liveStock = products.find(p => p.id === finalProduct.id)?.stock ?? 0;
      const stockDelta = Math.round(((finalProduct.stock || 0) - liveStock) * 1000) / 1000;
      if (stockDelta !== 0) {
        const stockResult = await adjustProductStock([{
          productId: finalProduct.id,
          delta: stockDelta,
          type: stockDelta > 0 ? 'purchase_entry' : 'manual_adjustment',
          reason: stockDelta > 0 ? (finalProduct.purchaseHistory?.[0]?.supplier || 'Entrada de estoque') : 'Ajuste manual via formulário',
        }]);
        if (!stockResult.ok) {
          toast.error(stockResult.error || 'Erro ao ajustar estoque.');
          setIsSaving(false);
          return;
        }
        finalProduct.stock = stockResult.changes![0].newStock;
      }
    }

    // Optimistic update — UI is instant, server sync happens in background
    setProducts(prev => prev.some(p => p.id === finalProduct.id)
      ? prev.map(p => p.id === finalProduct.id ? finalProduct : p)
      : [...prev, finalProduct]
    );
    // Produto existente: PUT /api/products/:id (mais rápido, sem transaction de 30s)
    // Produto novo: POST /api/products/sync (rota canônica de criação)
    const ok = isExisting ? await saveProductFast(finalProduct) : await saveProduct(finalProduct);
    if (!ok) {
      toast.error('Falha ao salvar no servidor. Verifique se o banco foi atualizado e reinicie o servidor.');
      setIsSaving(false);
      return;
    }
    productDetailCacheRef.current.delete(finalProduct.id);
    setIsEditing(false);
    setCurrentProduct({});
    setPurchaseHistoryDirty(false);
    setIsSaving(false);
    setImgSearch({ loading: false, results: [] });
  };

  const handleDelete = (id: string) => {
    setProductToDelete(id);
  };

  const confirmDelete = () => {
    if (productToDelete) {
      setPendingAuthAction({ type: 'deleteProduct', id: productToDelete });
      setProductToDelete(null);
    }
  };

  const filteredProducts = useMemo(() => {
    const searchLower = deferredSearch.trim().toLowerCase();
    
    let result = products;

    if (selectedCategory !== 'Todos') {
      result = result.filter(p => p.category === selectedCategory);
    }

    if (filterPromo) {
      result = result.filter(p => p.promoActive && p.promoPrice > 0);
    }

    if (searchLower) {
      result = result.filter(p => 
        (p.name || '').toLowerCase().includes(searchLower) ||
        String(p.code || '').includes(searchLower) ||
        p.barcode?.includes(searchLower) ||
        (p.category || '').toLowerCase().includes(searchLower)
      );
    }

    return [...result].sort((a, b) => {
      const aCode = a.code || 0;
      const bCode = b.code || 0;
      if (aCode && bCode) return aCode - bCode;
      if (aCode) return -1;
      if (bCode) return 1;
      return (a.name || '').localeCompare(b.name || '', 'pt-BR', { sensitivity: 'base' });
    });
  }, [products, deferredSearch, selectedCategory, filterPromo]);

  const handleEditCategory = (category: Category) => {
    setEditingCategoryId(category.id);
    setNewCategoryName(category.name);
    setNewCategoryDesc(category.description || '');
  };

  const handleCancelEditCategory = () => {
    setEditingCategoryId(null);
    setNewCategoryName('');
    setNewCategoryDesc('');
  };

  const handleSaveCategory = (e: React.FormEvent) => {
    e.preventDefault();
    const name = (newCategoryName || '').trim();
    if (!name) return;

    const updated = editingCategoryId
      ? categories.map(c => c.id === editingCategoryId ? { ...c, name, description: (newCategoryDesc || '').trim() } : c)
      : [{ id: Date.now().toString(), name, description: (newCategoryDesc || '').trim() }, ...categories];

    saveCategories(updated);
    setCategories(getCategories().sort((a, b) => a.name.localeCompare(b.name)));
    handleCancelEditCategory();
  };

  const handleDeleteCategory = async (id: string) => {
    if (!window.confirm('Tem certeza que deseja excluir esta categoria?')) return;
    setPendingAuthAction({ type: 'deleteCategory', id });
  };

  const handleEditUnit = (unit: Unit) => {
    setEditingUnitId(unit.id);
    setNewUnitName(unit.name);
    setNewUnitAbbr(unit.abbreviation);
  };

  const handleCancelEditUnit = () => {
    setEditingUnitId(null);
    setNewUnitName('');
    setNewUnitAbbr('');
  };

  const handleSaveUnit = (e: React.FormEvent) => {
    e.preventDefault();
    const name = (newUnitName || '').trim();
    const abbr = (newUnitAbbr || '').trim().toUpperCase();
    if (!name || !abbr) return;

    const updated = editingUnitId
      ? units.map(u => u.id === editingUnitId ? { ...u, name, abbreviation: abbr } : u)
      : [{ id: Date.now().toString(), name, abbreviation: abbr }, ...units];

    saveUnits(updated);
    setUnits(getUnits());
    handleCancelEditUnit();
  };

  const handleDeleteUnit = async (id: string) => {
    if (!window.confirm('Tem certeza que deseja excluir esta unidade?')) return;
    setPendingAuthAction({ type: 'deleteUnit', id });
  };

  const saveGlobalPkgs = async (pkgs: GlobalPkg[]) => {
    setGlobalPkgs(pkgs);
    await apiFetch('/api/companySettings/packagesGlobalConfig', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ packagesGlobalConfig: JSON.stringify(pkgs) }),
    });
  };

  const handleAddGlobalPkg = async () => {
    const lbl = newPkgLabel.trim();
    if (!lbl) return;
    if (globalPkgs.some(p => p.label.toLowerCase() === lbl.toLowerCase())) {
      toast.warning('Já existe uma embalagem com esse nome.');
      return;
    }
    const qty = parseInt(newPkgQty) || 1;
    const newPkg: GlobalPkg = { id: `pkg-${Date.now()}`, label: lbl, qty };
    await saveGlobalPkgs([...globalPkgs, newPkg]);
    setNewPkgLabel('');
    setNewPkgQty('6');
  };

  const handleDeleteGlobalPkg = async (id: string) => {
    if (id === 'un') { toast.warning('A embalagem "Unidade" não pode ser removida.'); return; }
    await saveGlobalPkgs(globalPkgs.filter(p => p.id !== id));
  };

  const handleUpdateGlobalPkgQty = async (id: string, qty: number) => {
    await saveGlobalPkgs(globalPkgs.map(p => p.id === id ? { ...p, qty } : p));
  };

  const handleUpdateGlobalPkgLabel = async (id: string, label: string) => {
    const lbl = label.trim();
    if (!lbl) return;
    if (globalPkgs.some(p => p.id !== id && p.label.toLowerCase() === lbl.toLowerCase())) {
      toast.warning('Já existe uma embalagem com esse nome.');
      return;
    }
    await saveGlobalPkgs(globalPkgs.map(p => p.id === id ? { ...p, label: lbl } : p));
  };

  const handleApplyPkgsToAll = async () => {
    setIsApplyingPkgs(true);
    try {
      const configJson = JSON.stringify(
        globalPkgs.map(p => ({ id: p.id, label: p.label, qty: p.qty, editable: p.id !== 'un' }))
      );
      // Atualiza SÓ packagesConfig no servidor — nunca reenvia o produto
      // inteiro (o stock do cache local podia estar desatualizado e
      // sobrescrever silenciosamente vendas concorrentes em todo o catálogo).
      const currentProducts = getProducts();
      const results = await Promise.all(
        currentProducts.map(p => savePackagesConfigOnly(p.id, configJson))
      );
      const failed = results.filter(ok => !ok).length;
      setProducts(getProducts());
      if (failed > 0) {
        toast.error(`Embalagens aplicadas com ${failed} falha(s) de ${currentProducts.length} produto(s).`);
      } else {
        toast.success(`Embalagens aplicadas a ${currentProducts.length} produto(s)!`);
      }
    } finally {
      setIsApplyingPkgs(false);
    }
  };

  const handleExportCSV = () => {
    const headers = [
      'Código',
      'Nome',
      'Categoria',
      'Unidade',
      'Estoque',
      priceLabels.cost,
      priceLabels.retail,
      priceLabels.wholesale,
      priceLabels.atacarejo,
      'Preço Fardo',
      'Qtd Caixa',
      'Código de Barras',
      'imagem_url'
    ];

    const csvRows = products.map(p => [
      p.code || '',
      `"${p.name.replace(/"/g, '""')}"`,
      `"${p.category.replace(/"/g, '""')}"`,
      p.unit || '',
      p.stock,
      p.buyPrice,
      p.sellPrice,
      p.wholesalePrice || '',
      p.atacarejoPrice || '',
      p.boxPrice || '',
      p.boxQuantity || '',
      p.barcode || '',
      p.imageUrl || ''
    ].join(','));

    const csvContent = [headers.map(header => `"${String(header).replace(/"/g, '""')}"`).join(','), ...csvRows].join('\n');
    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `catalogo_produtos_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleEditRef = useCallback((p: Product) => navigate(`/painel/produtos/editar/${p.id}`), [navigate]);
  // Edição unificada com o cadastro: mesma página cheia (/produtos/editar/:id).
  // O modal iframe foi aposentado — criava inconsistência visual e bugs de
  // sincronização (categorias vazias por corrida de eventos no iframe).
  const handleEditModalRef = useCallback((p: Product) => navigate(`/painel/produtos/editar/${p.id}`), [navigate]);
  const handleEditPriceRef = useCallback((p: Product) => {
    const user = getCurrentUser();
    const roles = getRoles();
    if (user) {
      const role = roles.find(r => r.id === user.roleId);
      if (role && !role.permissions.includes('editar_produto') && role.id !== 'admin' && role.id !== 'gerente') {
        toast.error('Você não tem permissão para alterar preços. Peça a um gerente.');
        return;
      }
    }
    setQuickPriceProduct(p);
  }, []);
  const handleDeleteRef = useCallback((id: string) => handleDelete(id), []);
  const handlePrintA4Ref = useCallback((p: Product) => handlePrintA4(p), []);

  const handleToggleSelectRef = useCallback((id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedProductIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleSharePriceRef = useCallback((p: Product, e: React.MouseEvent) => {
    e.stopPropagation();
    setProductsForShareCard([p]);
    setIsShareCardModalOpen(true);
  }, []);

  const handleOpenShareSelected = useCallback(() => {
    const selected = products.filter(p => selectedProductIds.has(p.id));
    if (selected.length === 0) {
      toast.info('Selecione pelo menos uma bebida nas caixinhas para gerar o card.');
      return;
    }
    setProductsForShareCard(selected);
    setIsShareCardModalOpen(true);
  }, [products, selectedProductIds]);

  const rowVirtualizer = useVirtualizer({
    count: filteredProducts.length,
    getScrollElement: () => document.getElementById('main-scroll-container'),
    // ProductRowMobile (card com botões de ação embaixo) é bem mais alto que
    // ProductRowDesktop (linha compacta) — estimativa fixa de 80px fazia as
    // linhas se sobreporem no mobile. measureElement (abaixo) corrige a
    // altura real após o primeiro render; isso aqui é só o chute inicial.
    estimateSize: () => isMobile ? 150 : 80,
    overscan: 3,
  });

  return (
    <div className="space-y-4 animate-in fade-in duration-500">
      <div className="flex justify-between items-end gap-3">
        <div className="min-w-0 space-y-1">
          <h1 className="text-[28px] sm:text-[34px] leading-none font-extrabold text-zinc-900 truncate">Produtos</h1>
          {products.length > 0 && (
            <p className="text-sm font-semibold text-stone-600 hidden sm:block">
              {[
                `${products.length} produtos`,
                lowStockCount > 0 && `${lowStockCount} com estoque baixo`,
                activePromoCount > 0 && `${activePromoCount} em promoção`,
              ].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          {uncompressedCount > 0 && (() => { const u = getCurrentUser(); return u?.roleId === 'admin' || u?.roleId === 'gerente'; })() && (
            <Button
              variant="outline"
              size="sm"
              disabled={!!compressProgress}
              onClick={handleBulkCompress}
              className="h-10 px-3 text-xs border-gray-200 text-gray-600 hover:bg-gray-50"
              title={`Comprimir ${uncompressedCount} imagens base64 para reduzir tamanho`}
            >
              <Minimize2 className="h-3.5 w-3.5 mr-1.5" />
              {compressProgress
                ? `${compressProgress.current}/${compressProgress.total}`
                : <span className="hidden sm:inline">Comprimir {uncompressedCount}</span>}
            </Button>
          )}
          <Button
            variant="outline"
            onClick={() => navigate('/painel/produtos/etiquetas')}
            className="h-11 px-3 sm:px-4 rounded-[14px] text-[15px] font-extrabold bg-white"
            title="Imprimir etiquetas de preço (folha A4)"
          >
            <Printer className="h-[18px] w-[18px]" /> <span className="hidden sm:inline">Etiquetas</span>
          </Button>
          <Button
            onClick={() => {
              const user = getCurrentUser();
              const roles = getRoles();
              if (user) {
                const role = roles.find(r => r.id === user.roleId);
                if (role && !role.permissions.includes('editar_produto') && role.id !== 'admin' && role.id !== 'gerente') {
                  toast.error('Você não tem permissão para cadastrar produtos. Peça a um gerente.');
                  return;
                }
              }
              navigate('/painel/produtos/novo');
            }}
            className="h-11 px-3 sm:px-5 rounded-[14px] text-[15px] font-extrabold"
          >
            <Plus className="h-[18px] w-[18px] text-amber-400" strokeWidth={2.6} /> <span className="hidden sm:inline">Novo produto</span>
          </Button>
        </div>
      </div>

      <AnimatePresence>
        {showBulkStockModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[100] flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ scale: 0.95, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 20 }}
              className="bg-white rounded-3xl p-8 max-w-md w-full shadow-2xl"
            >
              <div className="flex items-start justify-between gap-4 mb-6">
                <div>
                  <h3 className="text-2xl font-bold text-gray-900">Somar Estoque em Massa</h3>
                  <p className="text-sm text-gray-500 mt-1">
                    Digite um valor para somar ao estoque atual de todos os produtos.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (isApplyingBulkStock) return;
                    setShowBulkStockModal(false);
                  }}
                  className="text-gray-400 hover:text-gray-600 transition-colors"
                >
                  <span className="sr-only">Fechar</span>
                  ×
                </button>
              </div>

              <div className="space-y-3">
                <label className="text-sm font-semibold text-gray-700">Quantidade para somar no estoque</label>
                <Input
                  type="text"
                  inputMode="decimal"
                  autoFocus
                  className="h-12 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red focus:border-mr-red transition-colors"
                  value={bulkStockInput}
                  onChange={(e) => setBulkStockInput(e.target.value)}
                  placeholder="Ex: 10 ou 0,500"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleApplyBulkStock();
                    }
                  }}
                />
                <p className="text-xs text-gray-500">
                  O valor digitado será adicionado ao estoque atual de todos os produtos. Para itens por peso, você pode usar decimal.
                </p>
              </div>

              <div className="flex justify-end gap-3 pt-6">
                <Button
                  type="button"
                  variant="outline"
                  className="h-12 px-6 rounded-xl border-gray-200 text-gray-600 hover:bg-gray-50"
                  onClick={() => setShowBulkStockModal(false)}
                  disabled={isApplyingBulkStock}
                >
                  Cancelar
                </Button>
                <Button
                  type="button"
                  className="h-12 px-8 rounded-xl bg-blue-600 hover:bg-blue-700 text-white"
                  onClick={handleApplyBulkStock}
                  disabled={isApplyingBulkStock}
                >
                  {isApplyingBulkStock ? 'Aplicando...' : 'Aplicar em Todos'}
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}
        {isEditing && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[100] flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
          >
            <motion.div 
              initial={{ scale: 0.95, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 20 }}
              className="bg-white rounded-3xl w-full max-w-5xl shadow-2xl relative my-auto overflow-hidden flex flex-col max-h-[90vh]"
            >
              <Card className="border-0 shadow-none flex flex-col overflow-hidden h-full">
                <CardHeader className="bg-gray-50 border-b border-gray-100 shrink-0">
                  <CardTitle className="text-xl text-gray-800 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Package className="w-5 h-5 text-mr-red" />
                      {currentProduct.id ? 'Editar Produto' : 'Cadastrar Novo Produto'}
                    </div>
                    <button onClick={() => { setIsEditing(false); setImgSearch({ loading: false, results: [] }); }} className="text-gray-400 hover:text-gray-600 bg-gray-100 hover:bg-gray-200 rounded-full p-2 transition-colors">
                      <Trash2 className="w-4 h-4 opacity-0 hidden" />
                      <span className="font-bold px-1 text-xs">✕ Fechar</span>
                    </button>
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-3 sm:p-6 overflow-y-auto no-scrollbar flex-1">
                  <form onSubmit={handleSave} className="space-y-5">
                  {/* ── Tab navigation ── */}
                  <div className="flex gap-0 -mx-3 sm:-mx-6 px-3 sm:px-6 border-b border-gray-100">
                    {([
                      { id: 'dados' as const, label: 'Cadastro' },
                      { id: 'precos' as const, label: 'Preços' },
                      { id: 'kit' as const, label: 'Kit/Combo' },
                    ]).map(tab => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setFormTab(tab.id)}
                        className={`px-5 py-3 text-sm font-bold border-b-2 -mb-px transition-colors ${
                          formTab === tab.id
                            ? 'border-mr-red text-mr-red'
                            : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
                        }`}
                      >
                        {tab.label}
                        {tab.id === 'kit' && isKit && (
                          <span className="ml-1.5 inline-flex items-center justify-center w-4 h-4 rounded-full bg-amber-500 text-zinc-900 text-[9px] font-black align-middle">{kitItems.length}</span>
                        )}
                      </button>
                    ))}
                  </div>

                  {/* ── Tab 1: Cadastro ── */}
                  {formTab === 'dados' && (
                  <div className="flex flex-col sm:flex-row gap-4 sm:gap-6">
                    {/* ── Fields (left) ── */}
                    <div className="flex-1 min-w-0 space-y-3">
                      {/* Código + EAN */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-3">
                        <div className="space-y-1">
                          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Código interno</label>
                          <Input
                            disabled
                            className="h-10 rounded-xl bg-gray-100 border-gray-200 text-gray-500 text-sm"
                            value={currentProduct.code ? String(currentProduct.code) : 'Automático'}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">EAN / Código de Barras</label>
                          <Input
                            className="h-10 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red focus:border-mr-red transition-colors text-sm"
                            value={currentProduct.barcode || ''}
                            onChange={e => setCurrentProduct({...currentProduct, barcode: e.target.value})}
                            placeholder="Opcional"
                          />
                        </div>
                      </div>

                      {/* Nome */}
                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Nome do Produto *</label>
                        <Input
                          required
                          className="h-11 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red focus:border-mr-red transition-colors font-medium"
                          value={currentProduct.name || ''}
                          onChange={e => setCurrentProduct({...currentProduct, name: e.target.value})}
                          placeholder="Ex: Cerveja Skol Lata 350ml"
                        />
                      </div>

                      {/* Categoria + Unidade */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-3">
                        <div className="space-y-1">
                          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Categoria</label>
                          {categories.length > 0 ? (
                            <select
                              className="w-full h-10 px-3 rounded-xl bg-gray-50 border border-gray-200 focus:bg-white focus:ring-2 focus:ring-mr-red focus:border-mr-red transition-colors outline-none text-sm"
                              value={currentProduct.category || ''}
                              onChange={e => setCurrentProduct({...currentProduct, category: e.target.value})}
                            >
                              <option value="">— Nenhuma —</option>
                              {categories.map(cat => (
                                <option key={cat.id} value={cat.name}>{cat.name}</option>
                              ))}
                            </select>
                          ) : (
                            <Input className="h-10 rounded-xl bg-gray-50 border-gray-200 text-sm" value={currentProduct.category || ''} onChange={e => setCurrentProduct({...currentProduct, category: e.target.value})} placeholder="Opcional" />
                          )}
                        </div>
                        <div className="space-y-1">
                          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Unidade de Medida</label>
                          {units.length > 0 ? (
                            <select
                              className="w-full h-10 px-3 rounded-xl bg-gray-50 border border-gray-200 focus:bg-white focus:ring-2 focus:ring-mr-red focus:border-mr-red transition-colors outline-none text-sm"
                              value={currentProduct.unit || ''}
                              onChange={e => setCurrentProduct({...currentProduct, unit: e.target.value})}
                            >
                              <option value="">— Nenhuma —</option>
                              {units.map(unit => (
                                <option key={unit.id} value={unit.abbreviation}>{unit.name} ({unit.abbreviation})</option>
                              ))}
                            </select>
                          ) : (
                            <Input className="h-10 rounded-xl bg-gray-50 border-gray-200 text-sm" value={currentProduct.unit || ''} onChange={e => setCurrentProduct({...currentProduct, unit: e.target.value})} placeholder="Ex: un, kg, L" />
                          )}
                        </div>
                      </div>

                      {/* Descrição */}
                      <div className="space-y-1">
                        <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Observação / Descrição</label>
                        <textarea
                          className="w-full px-3 py-2 rounded-xl bg-gray-50 border border-gray-200 focus:bg-white focus:ring-2 focus:ring-mr-red focus:border-mr-red transition-colors outline-none text-sm resize-none"
                          rows={2}
                          value={descriptionInput}
                          onChange={e => setDescriptionInput(e.target.value)}
                          placeholder="Observação opcional..."
                        />
                      </div>

                      {/* Entrada de Estoque por Embalagem */}
                      {!currentProduct.isWeighted && (
                      <div className="space-y-3 p-4 rounded-2xl bg-green-50/60 border border-green-200">
                        <div className="flex items-center justify-between">
                          <p className="text-xs font-black text-green-700 uppercase tracking-wide flex items-center gap-1.5">
                            <Package className="w-3.5 h-3.5" /> Entrada de Estoque
                          </p>
                          <span className="text-[10px] bg-green-100 text-green-700 px-2 py-0.5 rounded-full font-bold border border-green-200">
                            Sempre em unidades
                          </span>
                        </div>

                        {/* Tipo de entrada */}
                        <div className="flex gap-1.5">
                          {(['unidade', 'fardo', 'caixa'] as const).map(type => (
                            <button
                              key={type}
                              type="button"
                              onClick={() => {
                                setInfoEntryType(type);
                                if (type === 'fardo') setInfoEntryUnitsPerPkg(String(currentProduct.boxQuantity || ''));
                                if (type === 'unidade') setInfoEntryUnitsPerPkg('1');
                              }}
                              className={`flex-1 py-2 text-[11px] font-bold rounded-lg border transition-all capitalize ${
                                infoEntryType === type
                                  ? 'bg-green-600 text-white border-green-600 shadow-sm'
                                  : 'bg-white text-gray-500 border-gray-200 hover:bg-gray-50'
                              }`}
                            >
                              {type.charAt(0).toUpperCase() + type.slice(1)}
                            </button>
                          ))}
                        </div>

                        <div className={`grid gap-2 ${infoEntryType === 'unidade' ? 'grid-cols-2' : 'grid-cols-3'}`}>
                          <div className="space-y-1">
                            <label className="text-[9px] font-bold text-gray-500 uppercase">
                              Qtd de {infoEntryType === 'unidade' ? 'unidades' : infoEntryType === 'fardo' ? 'fardos' : 'caixas'}
                            </label>
                            <Input
                              type="number"
                              min="1"
                              className="h-9 rounded-lg border-gray-200 bg-white text-sm"
                              value={infoEntryQty}
                              onChange={e => setInfoEntryQty(e.target.value)}
                              placeholder="1"
                            />
                          </div>
                          {infoEntryType !== 'unidade' && (
                            <div className="space-y-1">
                              <label className="text-[9px] font-bold text-gray-500 uppercase">
                                Un por {infoEntryType}
                              </label>
                              <Input
                                type="number"
                                min="1"
                                className="h-9 rounded-lg border-gray-200 bg-white text-sm"
                                value={infoEntryUnitsPerPkg}
                                onChange={e => setInfoEntryUnitsPerPkg(e.target.value)}
                                placeholder={infoEntryType === 'fardo' ? String(currentProduct.boxQuantity || 6) : '24'}
                              />
                            </div>
                          )}
                          <div className="space-y-1">
                            <label className="text-[9px] font-bold text-gray-500 uppercase">Custo Total (R$)</label>
                            <Input
                              type="text"
                              inputMode="numeric"
                              className="h-9 rounded-lg border-gray-200 bg-white text-sm"
                              value={infoEntryTotalCost}
                              onChange={e => setInfoEntryTotalCost(formatCurrencyInput(e.target.value))}
                              placeholder="213,12"
                            />
                          </div>
                        </div>

                        {/* Fornecedor + Data */}
                        <div className="grid grid-cols-2 gap-2">
                          <div className="space-y-1">
                            <label className="text-[9px] font-bold text-gray-500 uppercase">Fornecedor</label>
                            <Input
                              className="h-9 rounded-lg border-gray-200 bg-white text-xs"
                              value={infoEntrySupplier}
                              onChange={e => setInfoEntrySupplier(e.target.value)}
                              placeholder="Ex: Ambev"
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="text-[9px] font-bold text-gray-500 uppercase">Data</label>
                            <Input
                              type="date"
                              className="h-9 rounded-lg border-gray-200 bg-white text-xs"
                              value={infoEntryDate}
                              onChange={e => setInfoEntryDate(e.target.value)}
                            />
                          </div>
                        </div>

                        {/* Preview do cálculo */}
                        {(() => {
                          const qty = parseFloat(infoEntryQty) || 0;
                          const upp = infoEntryType === 'unidade' ? 1 : (parseFloat(infoEntryUnitsPerPkg) || 0);
                          const totalUn = infoEntryType === 'unidade' ? qty : qty * upp;
                          const totalCost = parseCurrency(infoEntryTotalCost);
                          const unitCost = totalUn > 0 && totalCost > 0 ? totalCost / totalUn : 0;
                          const canShow = totalUn > 0 && totalCost > 0;
                          if (!canShow) return null;
                          return (
                            <div className="bg-green-700 text-white p-3 rounded-xl shadow-md">
                              <div className="flex justify-between items-start">
                                <div>
                                  <p className="text-[9px] font-bold uppercase opacity-70">Entra no estoque</p>
                                  <p className="text-xl font-black">{totalUn} UN</p>
                                  {infoEntryType !== 'unidade' && (
                                    <p className="text-[9px] opacity-60">{qty} {infoEntryType}(s) × {upp} un</p>
                                  )}
                                </div>
                                <div className="text-right">
                                  <p className="text-[9px] font-bold uppercase opacity-70">Custo unitário</p>
                                  <p className="text-xl font-black">{formatCurrency(unitCost)}</p>
                                  <p className="text-[9px] opacity-60">{infoEntryTotalCost} ÷ {totalUn} = {formatCurrency(unitCost)}</p>
                                </div>
                              </div>
                              <div className="mt-2 pt-2 border-t border-white/20 text-[9px] opacity-70">
                                Estoque após entrada: {(currentProduct.stock || 0) + totalUn} unidades
                              </div>
                            </div>
                          );
                        })()}

                        <button
                          type="button"
                          onClick={handleInfoStockEntry}
                          disabled={!infoEntryTotalCost || !infoEntryQty || (infoEntryType !== 'unidade' && !infoEntryUnitsPerPkg)}
                          className="w-full h-10 bg-green-600 hover:bg-green-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold rounded-xl text-sm flex items-center justify-center gap-2 transition-colors"
                        >
                          <Plus className="w-4 h-4" /> Adicionar ao Estoque
                        </button>
                      </div>
                      )}

                      {/* Estoque atual (edição manual / produtos pesados) */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between">
                          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">
                            {currentProduct.isWeighted ? `Estoque Atual (kg) *` : 'Estoque Atual (UN) — ajuste manual'}
                          </label>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${(currentProduct.stock || 0) <= 5 ? 'bg-red-100 text-red-600' : 'bg-green-100 text-green-600'}`}>
                            {currentProduct.isWeighted ? `${Number(currentProduct.stock || 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 })} kg` : (currentProduct.stock || 0)} em estoque
                          </span>
                        </div>
                        <Input
                          type="number"
                          required
                          className="h-10 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red focus:border-mr-red transition-colors"
                          value={currentProduct.stock !== undefined ? currentProduct.stock : ''}
                          step={currentProduct.isWeighted ? "0.001" : "1"}
                          onChange={e => setCurrentProduct({...currentProduct, stock: e.target.value === '' ? undefined : parseFloat(e.target.value)})}
                          placeholder="0"
                        />
                        {!currentProduct.isWeighted && (
                          <p className="text-[10px] text-gray-400">Use a entrada acima para dar entrada por embalagem. Edite aqui apenas para correções.</p>
                        )}
                      </div>

                      {/* Venda por Peso */}
                      <div className="flex items-center justify-between p-3 rounded-xl border border-amber-200 bg-amber-50/40">
                        <div>
                          <p className="text-sm font-semibold text-gray-700">Permite fracionamento (venda por kg)</p>
                          <p className="text-[11px] text-gray-500">O preço será calculado por peso no PDV.</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setCurrentProduct(prev => ({ ...prev, isWeighted: !prev.isWeighted }))}
                          className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none shrink-0 ${currentProduct.isWeighted ? 'bg-amber-500' : 'bg-gray-200'}`}
                        >
                          <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${currentProduct.isWeighted ? 'translate-x-6' : 'translate-x-1'}`} />
                        </button>
                      </div>
                      {currentProduct.isWeighted && (
                        <div className="space-y-1 pl-1">
                          <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Peso Padrão do Pacote (g)</label>
                          <Input
                            type="number"
                            step="1"
                            min="0"
                            className="h-10 rounded-xl bg-gray-50 border-gray-200 text-sm"
                            value={currentProduct.packageWeightGrams ?? ''}
                            onChange={e => setCurrentProduct({ ...currentProduct, packageWeightGrams: e.target.value === '' ? 0 : parseFloat(e.target.value) })}
                            placeholder="Ex: 500"
                          />
                        </div>
                      )}
                    </div>

                    {/* ── Image area (right) ── */}
                    <div className="w-44 shrink-0 flex flex-col gap-3">
                      <label className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Foto do Produto</label>

                      {/* Preview */}
                      <div
                        className="w-full aspect-square rounded-2xl border-2 border-dashed border-gray-200 bg-gray-50 overflow-hidden flex items-center justify-center cursor-pointer hover:border-mr-red/40 hover:bg-red-50/20 transition-colors group relative"
                        onClick={() => window.open(`https://www.google.com/search?tbm=isch&q=${encodeURIComponent(currentProduct.name || '')}`, '_blank')}
                        title="Clique para buscar imagem no Google"
                      >
                        {isUploadingImage ? (
                          <div className="flex flex-col items-center gap-2 text-amber-500">
                            <span className="w-8 h-8 border-2 border-amber-500 border-t-transparent rounded-full animate-spin" />
                            <span className="text-[10px] font-semibold">Carregando...</span>
                          </div>
                        ) : currentProduct.imageUrl && !imageUrlError ? (
                          <img
                            key={currentProduct.imageUrl}
                            src={currentProduct.imageUrl}
                            alt={currentProduct.name}
                            className="w-full h-full object-cover"
                            onError={handleImageError}
                          />
                        ) : (
                          <div className="flex flex-col items-center gap-2 text-gray-300 group-hover:text-mr-red/50 transition-colors p-4">
                            <ImageIcon className="w-10 h-10" />
                            <span className="text-[10px] font-bold text-center leading-tight">
                              {imageUrlError ? 'URL inválida' : 'Buscar foto no Google'}
                            </span>
                          </div>
                        )}
                        {currentProduct.imageUrl && !isUploadingImage && !imageUrlError && (
                          <div className="absolute inset-0 bg-black/0 group-hover:bg-black/20 transition-colors flex items-center justify-center">
                            <Search className="w-6 h-6 text-white opacity-0 group-hover:opacity-100 transition-opacity" />
                          </div>
                        )}
                      </div>

                      {/* Upload do dispositivo */}
                      <input
                        ref={imageInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={handleImageUpload}
                      />
                      <button
                        type="button"
                        onClick={() => imageInputRef.current?.click()}
                        disabled={isUploadingImage}
                        className="flex items-center justify-center gap-1.5 h-9 rounded-xl border-2 border-dashed border-gray-200 bg-gray-50 hover:border-mr-red/50 hover:bg-red-50/20 transition-colors text-xs font-bold text-gray-500 hover:text-mr-red disabled:opacity-50"
                      >
                        {isUploadingImage
                          ? <><span className="w-3.5 h-3.5 border-2 border-gray-400 border-t-transparent rounded-full animate-spin" /> Enviando...</>
                          : <><Upload className="w-3.5 h-3.5" /> Enviar do dispositivo</>
                        }
                      </button>

                      {/* URL manual */}
                      <div className="space-y-1">
                        <label className="text-[10px] font-semibold text-gray-400 uppercase tracking-wide">
                          URL da Imagem
                          {isUploadingImage && <span className="ml-1 text-amber-600 normal-case font-normal">resolvendo...</span>}
                        </label>
                        <Input
                          className="h-9 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red focus:border-mr-red transition-colors text-xs"
                          value={currentProduct.imageUrl?.startsWith('data:') || currentProduct.imageUrl?.startsWith('/uploads/') ? '' : (currentProduct.imageUrl || '')}
                          onChange={e => handleImageUrlInput(e.target.value)}
                          onBlur={e => handleImageUrlChange(e.target.value)}
                          placeholder="https://... ou cole link do imgbb/imgur"
                        />
                      </div>

                      {/* Busca de imagens embutida */}
                      <div className="space-y-2">
                        <button
                          type="button"
                          onClick={() => searchImages(currentProduct.name || '')}
                          disabled={imgSearch.loading || !currentProduct.name}
                          className="flex items-center gap-1.5 text-xs text-blue-600 hover:text-blue-800 font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          <Search className="w-3.5 h-3.5" />
                          {imgSearch.loading ? 'Buscando...' : `Buscar imagens · ${currentProduct.name || ''}`}
                        </button>

                        {imgSearch.results.length > 0 && (
                          <div className="grid grid-cols-4 gap-1.5 max-h-52 overflow-y-auto rounded-xl border border-gray-100 p-1.5">
                            {imgSearch.results.map((r, i) => (
                              <button
                                key={i}
                                type="button"
                                title={r.title}
                                className="aspect-square rounded-lg overflow-hidden border-2 border-transparent hover:border-blue-400 focus:border-blue-500 transition-colors"
                                onClick={() => {
                                  handleImageUrlChange(r.image);
                                  setImgSearch({ loading: false, results: [] });
                                }}
                              >
                                <img src={r.thumbnail} alt={r.title} className="w-full h-full object-cover" loading="lazy" />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      {currentProduct.imageUrl && (
                        <button
                          type="button"
                          className="text-[10px] text-red-400 hover:text-red-600 font-medium text-center"
                          onClick={() => setCurrentProduct({...currentProduct, imageUrl: ''})}
                        >
                          Remover imagem
                        </button>
                      )}
                    </div>
                  </div>
                  )}

                  {/* ── Tab 2: Preços ── */}
                  {formTab === 'precos' && (
                  <div className="space-y-0 divide-y divide-gray-100">

                    {/* ── EMBALAGEM ── */}
                    <div className="py-3 space-y-2">
                      <p className="text-[10px] font-black uppercase text-gray-400 tracking-widest">Embalagem</p>
                      <div className="flex items-center gap-3">
                        <span className="w-24 sm:w-36 shrink-0 text-sm text-gray-600">Tipo</span>
                        <div className="flex bg-gray-100 p-1 rounded-xl gap-1">
                          {(['fardo', 'caixa', 'maço'] as const).map(t => (
                            <button
                              key={t}
                              type="button"
                              onClick={() => setCurrentProduct({ ...currentProduct, boxType: t })}
                              className={`px-4 py-1.5 rounded-lg text-sm font-bold capitalize transition-all ${
                                (currentProduct.boxType ?? 'fardo') === t
                                  ? 'bg-white text-blue-700 shadow-sm'
                                  : 'text-gray-500 hover:text-gray-700'
                              }`}
                            >
                              {t === 'fardo' ? 'Fardo' : t === 'caixa' ? 'Caixa' : 'Maço'}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="w-24 sm:w-36 shrink-0 text-sm text-gray-600">
                          Qtd no {(currentProduct.boxType ?? 'fardo') === 'caixa' ? 'Caixa' : (currentProduct.boxType ?? 'fardo') === 'maço' ? 'Maço' : 'Fardo'}
                        </span>
                        <Input
                          type="number"
                          className="h-8 w-28 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red focus:border-mr-red transition-colors"
                          value={currentProduct.boxQuantity !== undefined ? currentProduct.boxQuantity : ''}
                          onChange={e => {
                            const newQty = e.target.value === '' ? undefined : parseInt(e.target.value);
                            setCurrentProduct({...currentProduct, boxQuantity: newQty});
                            const rPrice = parseCurrency(sellPriceInput);
                            if (newQty && newQty > 1 && rPrice > 0) {
                              setBoxPriceInput((rPrice * newQty).toFixed(2).replace('.', ','));
                            }
                          }}
                          placeholder="Ex: 12"
                        />
                      </div>
                    </div>

                    {/* ── VAREJO ── */}
                    <div className="py-3 space-y-2">
                      <p className="text-[10px] font-black uppercase text-gray-400 tracking-widest">{priceLabels.retailSection}</p>

                      {/* Custo */}
                      <div className="flex items-start gap-3">
                        <span className="w-24 sm:w-36 shrink-0 pt-2 text-sm text-gray-600">{priceLabels.cost} (R$) *</span>
                        <div className="flex-1 space-y-2">
                          <div className="flex items-center gap-2">
                            <Input
                              type="text"
                              inputMode="numeric"
                              required
                              className="h-8 flex-1 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red focus:border-mr-red transition-colors"
                              value={buyPriceInput || ''}
                              onChange={e => setBuyPriceInput(formatCurrencyInput(e.target.value))}
                              placeholder="0,00"
                            />
                            <div className="flex items-center gap-1">
                              {averageCost && (
                                <div className="flex items-center gap-1 px-2 py-0.5 bg-blue-50 text-blue-600 rounded-full text-[9px] font-bold border border-blue-100 whitespace-nowrap">
                                  <TrendingUp className="w-3 h-3" />
                                  MEDIO: {formatCurrency(averageCost)}
                                </div>
                              )}
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-8 text-[10px] uppercase font-bold text-mr-red hover:bg-mr-red/5 gap-1 whitespace-nowrap"
                                onClick={() => setShowCostCalc(!showCostCalc)}
                              >
                                <Calculator className="w-3 h-3" />
                                Nota
                              </Button>
                            </div>
                          </div>
                          {showCostCalc && (
                        <div className="p-4 bg-mr-red/5 rounded-2xl border border-mr-red/10 space-y-4 animate-in slide-in-from-top-2 duration-200">
                          <div className="flex justify-between items-center">
                            <p className="text-xs font-black text-mr-red uppercase">Entrada de Nota do Fornecedor</p>
                            <span className="text-[10px] bg-mr-red/10 px-2 py-0.5 rounded-full text-mr-red font-bold">CALCULADORA</span>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="space-y-1">
                              <label className="text-[10px] font-bold text-gray-500 uppercase flex items-center gap-1">
                                <Truck className="w-3 h-3" /> Fornecedor
                              </label>
                              <Input
                                className="h-10 text-sm rounded-xl border-gray-200"
                                placeholder="Ex: Ambev, Coca-Cola..."
                                value={calcSupplier || ''}
                                onChange={e => setCalcSupplier(e.target.value)}
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="text-[10px] font-bold text-gray-500 uppercase flex items-center gap-1">
                                <Calendar className="w-3 h-3" /> Data da Compra
                              </label>
                              <Input
                                type="date"
                                className="h-10 text-sm rounded-xl border-gray-200"
                                value={calcDate || ''}
                                onChange={e => setCalcDate(e.target.value)}
                              />
                            </div>
                          </div>

                          <div className="p-3 bg-white/50 rounded-xl border border-gray-100 space-y-3">
                            <p className="text-[10px] font-bold text-gray-400 uppercase">Quantidades e Valores</p>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-3">
                              <div className="space-y-1 col-span-2">
                                <label className="text-[9px] font-bold text-gray-500 uppercase">Tipo de Entrada</label>
                                <div className="flex flex-wrap gap-2">
                                  {units.map((unit) => (
                                    <button
                                      key={unit.id}
                                      type="button"
                                      onClick={() => {
                                        setCalcUnitType(unit.abbreviation);
                                        setCurrentProduct(prev => ({ ...prev, unit: unit.abbreviation }));
                                        if (unit.abbreviation.toUpperCase() === 'UND' || unit.abbreviation.toUpperCase() === 'UN') {
                                          setCalcQtyPerBox('1');
                                        }
                                      }}
                                      className={`flex-1 min-w-[80px] py-2 rounded-lg text-[10px] font-bold uppercase transition-all border ${
                                        calcUnitType === unit.abbreviation
                                          ? 'bg-mr-red text-white border-mr-red shadow-sm'
                                          : 'bg-white text-gray-500 border-gray-200 hover:bg-gray-50'
                                      }`}
                                    >
                                      {unit.name}
                                    </button>
                                  ))}
                                </div>
                              </div>
                              <div className="space-y-1">
                                <label className="text-[9px] font-bold text-gray-500 uppercase">
                                  Qtd de {units.find(u => u.abbreviation === calcUnitType)?.name || 'Itens'}
                                </label>
                                <Input
                                  type="number"
                                  className="h-9 text-sm rounded-lg border-gray-200"
                                  placeholder="Ex: 5"
                                  value={calcQty || ''}
                                  onChange={e => setCalcQty(e.target.value)}
                                />
                              </div>
                              <div className="space-y-1">
                                <label className="text-[9px] font-bold text-gray-500 uppercase">
                                  Unid. por {units.find(u => u.abbreviation === calcUnitType)?.name || 'Item'}
                                </label>
                                <Input
                                  type="number"
                                  className="h-9 text-sm rounded-lg border-gray-200"
                                  placeholder={(calcUnitType.toUpperCase() === 'UND' || calcUnitType.toUpperCase() === 'UN') ? '1' : 'Ex: 12'}
                                  disabled={calcUnitType.toUpperCase() === 'UND' || calcUnitType.toUpperCase() === 'UN'}
                                  value={(calcUnitType.toUpperCase() === 'UND' || calcUnitType.toUpperCase() === 'UN') ? '1' : calcQtyPerBox}
                                  onChange={e => setCalcQtyPerBox(e.target.value)}
                                />
                              </div>
                              <div className="space-y-1 col-span-2">
                                <label className="text-[9px] font-bold text-gray-500 uppercase">Valor Total Pago (R$)</label>
                                <Input
                                  type="text"
                                  inputMode="numeric"
                                  className="h-9 text-sm rounded-lg border-gray-200"
                                  placeholder="Ex: 75,00"
                                  value={calcTotal || ''}
                                  onChange={e => setCalcTotal(formatCurrencyInput(e.target.value))}
                                />
                              </div>
                            </div>
                          </div>

                          {(calcTotal && calcQty) && (
                            <div className="bg-mr-red text-white p-3 rounded-xl text-center shadow-lg shadow-mr-red/20">
                              <p className="text-[10px] uppercase font-bold opacity-80">Custo Unitario Calculado</p>
                              <p className="text-2xl font-black">
                                {formatCurrency(parseCurrency(calcTotal) / (
                                  (calcQty && calcQtyPerBox)
                                    ? (parseFloat(calcQty) * parseFloat(calcQtyPerBox))
                                    : (parseFloat(calcQty) || 1)
                                ))}
                              </p>
                              <p className="text-[9px] font-medium opacity-70">
                                Total de {(calcQty && calcQtyPerBox) ? (parseFloat(calcQty) * parseFloat(calcQtyPerBox)) : calcQty} unidades
                              </p>
                              <div className="mt-2 pt-2 border-t border-white/20">
                                <p className="text-[10px] font-bold">
                                  Novo Estoque: {(currentProduct.stock || 0) + ((calcQty && calcQtyPerBox) ? (parseFloat(calcQty) * parseFloat(calcQtyPerBox)) : (parseFloat(calcQty) || 0))} unidades
                                </p>
                              </div>
                            </div>
                          )}

                          {currentProduct.purchaseHistory && currentProduct.purchaseHistory.length > 0 && (
                            <div className="bg-white/50 rounded-xl border border-gray-100 p-3 space-y-2">
                              <p className="text-[10px] font-bold text-gray-400 uppercase flex items-center gap-1">
                                <History className="w-3 h-3" /> Historico de Custos
                              </p>
                              <div className="space-y-1.5 max-h-[300px] overflow-y-auto pr-1 custom-scrollbar">
                                {currentProduct.purchaseHistory.map((record) => {
                                  const dateObj = record.date ? new Date(record.date.includes('T') ? record.date : record.date + 'T12:00:00') : null;
                                  const isValidDate = dateObj && !isNaN(dateObj.getTime());

                                  return (
                                    <div key={record.id} className="flex justify-between items-center text-[10px] bg-white p-2 rounded-lg border border-gray-50 group/item">
                                      <div className="flex flex-col">
                                        <span className="font-bold text-gray-700">
                                          {isValidDate ? dateObj.toLocaleDateString('pt-BR') : 'Data n/i'}
                                        </span>
                                        <span className="text-gray-400 truncate max-w-[80px]">{record.supplier}</span>
                                      </div>
                                      <div className="flex flex-col items-center px-1">
                                        <span className="text-[8px] font-bold text-gray-400 uppercase">Entrada</span>
                                        <span className="font-bold text-mr-red-dark">
                                          {(record as any).purchaseQty || record.quantity} {(record as any).unitType || 'UN'}
                                        </span>
                                      </div>
                                      <div className="text-right flex flex-col">
                                        <span className="font-black text-mr-red">{formatCurrency(record.unitCost)}</span>
                                        <span className="text-[8px] text-gray-400">Total: {record.quantity} un</span>
                                      </div>
                                      <div className="text-right flex flex-col pl-2 border-l border-gray-100 ml-2">
                                        <span className="text-[8px] font-bold text-gray-400 uppercase">Pago</span>
                                        <span className="font-bold text-gray-700">{formatCurrency(record.totalValue)}</span>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => deletePurchaseHistory(record.id)}
                                        className="ml-2 p-1 text-gray-300 hover:text-red-500 transition-colors opacity-0 group-hover/item:opacity-100"
                                        title="Excluir registro"
                                      >
                                        <Trash2 size={12} />
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          <div className="flex gap-2">
                            <Button
                              type="button"
                              className="flex-1 h-11 bg-mr-red hover:bg-mr-red-dark text-white text-sm font-bold rounded-xl shadow-md"
                              onClick={applyCostCalc}
                              disabled={!calcTotal || !calcQty}
                            >
                              Aplicar e Registrar Compra
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              className="h-11 px-4 text-sm font-bold rounded-xl border-gray-200 bg-white"
                              onClick={() => setShowCostCalc(false)}
                            >
                              Sair
                            </Button>
                          </div>
                        </div>
                      )}

                        </div>
                      </div>

                      {/* Preço Varejo */}
                      <div className="flex items-start gap-3">
                        <span className="w-24 sm:w-36 shrink-0 pt-2 text-sm text-gray-600">{currentProduct.isWeighted ? `${priceLabels.retail} por Kg (R$) *` : `${priceLabels.retail} (R$) *`}</span>
                        <div className="flex-1 space-y-2">
                          <div className="flex items-center gap-2">
                            <Input type="text" inputMode="numeric" required className="h-8 flex-1 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red focus:border-mr-red transition-colors" value={sellPriceInput || ''} onChange={e => {
                              const v = formatCurrencyInput(e.target.value);
                              setSellPriceInput(v);
                              const bQty = currentProduct.boxQuantity || 0;
                              if (bQty > 1) {
                                const unit = parseCurrency(v);
                                if (unit > 0) setBoxPriceInput((unit * bQty).toFixed(2).replace('.', ','));
                              }
                            }} placeholder="0,00" />
                            <button type="button" onClick={() => setShowMarginCalc(!showMarginCalc)} className="h-8 text-[10px] font-bold text-mr-red flex items-center gap-1 bg-mr-red/10 px-2 rounded-md transition-colors whitespace-nowrap">
                              <Calculator className="w-3 h-3" /> Sugerir
                            </button>
                          </div>
                          {getMarginFeedback(sellPriceInput)}
                          {showMarginCalc && !currentProduct.isWeighted && (
                        <div className="bg-gray-50 rounded-xl p-4 border border-gray-200 mb-4 space-y-4 animate-in fade-in slide-in-from-top-2">
                          <div className="flex items-center justify-between pb-2 border-b border-gray-100">
                            <h4 className="text-xs font-bold text-gray-700 uppercase tracking-wider flex items-center gap-2">
                              <Calculator className="w-4 h-4 text-mr-red" />
                              Calculadora de Margem
                            </h4>
                          </div>

                          <div className="flex flex-wrap gap-2">
                            <button type="button" onClick={() => { setMarginRetail('20'); setMarginWholesale('12'); }} className="text-[10px] bg-white border border-gray-200 shadow-sm rounded-md px-2 py-1 hover:border-mr-red hover:text-mr-red font-medium text-gray-600 transition-colors">🍺 Cervejas</button>
                            <button type="button" onClick={() => { setMarginRetail('30'); setMarginWholesale('15'); }} className="text-[10px] bg-white border border-gray-200 shadow-sm rounded-md px-2 py-1 hover:border-mr-red hover:text-mr-red font-medium text-gray-600 transition-colors">🥤 Refris</button>
                            <button type="button" onClick={() => { setMarginRetail('20'); setMarginWholesale('10'); }} className="text-[10px] bg-white border border-gray-200 shadow-sm rounded-md px-2 py-1 hover:border-mr-red hover:text-mr-red font-medium text-gray-600 transition-colors">💧 Água/Básicos</button>
                            <button type="button" onClick={() => { setMarginRetail('40'); setMarginWholesale('20'); }} className="text-[10px] bg-white border border-gray-200 shadow-sm rounded-md px-2 py-1 hover:border-mr-red hover:text-mr-red font-medium text-gray-600 transition-colors">🥃 Destilados</button>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-3">
                            <div className="space-y-1">
                              <label className="text-[10px] font-bold text-gray-500 uppercase">% Lucro Varejo</label>
                              <Input
                                type="text"
                                inputMode="numeric"
                                className="h-10 text-sm bg-white"
                                value={marginRetail}
                                onChange={e => setMarginRetail(e.target.value.replace(/[^0-9,]/g, ''))}
                                placeholder="13,38"
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="text-[10px] font-bold text-gray-500 uppercase">% Lucro Atacado</label>
                              <Input
                                type="text"
                                inputMode="numeric"
                                className="h-10 text-sm bg-white"
                                value={marginWholesale}
                                onChange={e => setMarginWholesale(e.target.value.replace(/[^0-9,]/g, ''))}
                                placeholder="10,03"
                              />
                            </div>
                          </div>

                          {previews && (
                            <div className="bg-white/50 p-3 rounded-xl border border-gray-100 space-y-2">
                              <p className="text-[10px] font-bold text-gray-400 uppercase">Valores Sugeridos:</p>
                              <div className="grid grid-cols-2 gap-4">
                                <div className="flex flex-col">
                                  <span className="text-[9px] text-gray-500 font-bold uppercase">Varejo</span>
                                  <span className="text-sm font-black text-gray-900">{formatCurrency(previews.retail)}</span>
                                </div>
                                <div className="flex flex-col">
                                  <span className="text-[9px] text-gray-500 font-bold uppercase">Atacado</span>
                                  <span className="text-sm font-black text-mr-red">{formatCurrency(previews.wholesale)}</span>
                                </div>
                                {previews.box > 0 && (
                                  <>
                                    <div className="flex flex-col col-span-2 pt-1 border-t border-gray-100">
                                      <span className="text-[9px] text-gray-500 font-bold uppercase">{currentProduct.boxType === 'caixa' ? 'Caixa' : currentProduct.boxType === 'maço' ? 'Maço' : 'Fardo'} Varejo ({currentProduct.boxQuantity} un)</span>
                                      <span className="text-sm font-black text-blue-600">{formatCurrency(previews.box)}</span>
                                    </div>
                                    <div className="flex flex-col col-span-2 pt-1 border-t border-gray-100">
                                      <span className="text-[9px] text-gray-500 font-bold uppercase">{currentProduct.boxType === 'caixa' ? 'Caixa' : currentProduct.boxType === 'maço' ? 'Maço' : 'Fardo'} Atacado ({currentProduct.boxQuantity} un)</span>
                                      <span className="text-sm font-black text-mr-red">{formatCurrency(previews.wholesaleBox)}</span>
                                    </div>
                                  </>
                                )}
                              </div>
                            </div>
                          )}

                          <div className="flex gap-2 pt-2">
                            <Button
                              type="button"
                              className="flex-1 h-9 bg-mr-red hover:bg-mr-red-dark text-white text-xs font-bold rounded-lg shadow-sm"
                              onClick={applyMarginCalc}
                            >
                              Aplicar Sugestão
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              className="h-9 px-3 text-xs font-bold rounded-lg border-gray-200 bg-white"
                              onClick={() => setShowMarginCalc(false)}
                            >
                              Sair
                            </Button>
                          </div>
                        </div>
                      )}

                        </div>
                      </div>

                      {/* Fardo/Caixa */}
                      <div className="flex items-start gap-3">
                        <span className="w-24 sm:w-36 shrink-0 pt-2 text-sm text-gray-600">
                          {(currentProduct.boxType ?? 'fardo') === 'caixa' ? 'Caixa' : (currentProduct.boxType ?? 'fardo') === 'maço' ? 'Maço' : 'Fardo'} (R$)
                          {(currentProduct.boxQuantity || 0) > 1 && <span className="ml-1 text-[10px] text-blue-600">({currentProduct.boxQuantity} un)</span>}
                        </span>
                        <div className="flex-1 space-y-1">
                          <Input type="text" inputMode="numeric" className="h-8 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red focus:border-mr-red transition-colors" value={boxPriceInput || ''} onChange={e => setBoxPriceInput(formatCurrencyInput(e.target.value))} placeholder="0,00" />
                          {getMarginFeedback(boxPriceInput, parseCurrency(buyPriceInput) * (currentProduct.boxQuantity || 1))}
                        </div>
                      </div>
                    </div>

                    {/* ── ATACADO ── */}
                    <div className="py-3 space-y-2">
                      <p className="text-[10px] font-black uppercase text-gray-400 tracking-widest">{priceLabels.wholesaleSection}</p>

                      {/* Atacado Unitário */}
                      <div className="flex items-start gap-3">
                        <span className="w-24 sm:w-36 shrink-0 pt-2 text-sm text-gray-600">{priceLabels.wholesale} (R$)</span>
                        <div className="flex-1 space-y-1">
                          <div className="flex items-center gap-2">
                            <Input
                              type="text"
                              inputMode="numeric"
                              className="h-8 flex-1 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red focus:border-mr-red transition-colors"
                              value={wholesalePriceInput || ''}
                              onChange={e => setWholesalePriceInput(formatCurrencyInput(e.target.value))}
                              placeholder="0,00"
                            />
                            <span className="text-xs text-gray-400 whitespace-nowrap shrink-0">a partir de</span>
                            <Input type="number" min="1" className="h-8 w-14 rounded-lg bg-gray-50 border-gray-200 text-sm text-center shrink-0" value={wholesaleMinQtyInput} onChange={e => setWholesaleMinQtyInput(e.target.value)} placeholder="—" />
                            <span className="text-xs text-gray-400 whitespace-nowrap shrink-0">un</span>
                          </div>
                          {getMarginFeedback(wholesalePriceInput)}
                        </div>
                      </div>

                      {/* Atacarejo */}
                      <div className="flex items-start gap-3">
                        <span className="w-24 sm:w-36 shrink-0 pt-2 text-sm text-gray-600">{priceLabels.atacarejo} Unitário (R$)</span>
                        <div className="flex-1 space-y-1">
                          <div className="flex items-center gap-2">
                            <Input type="text" inputMode="numeric" className="h-8 flex-1 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red focus:border-mr-red transition-colors" value={atacarejoPriceInput || ''} onChange={e => setAtacarejoPriceInput(formatCurrencyInput(e.target.value))} placeholder="0,00" />
                            <span className="text-xs text-gray-400 whitespace-nowrap shrink-0">a partir de</span>
                            <Input type="number" min="1" className="h-8 w-14 rounded-lg bg-gray-50 border-gray-200 text-sm text-center shrink-0" value={atacarejoMinQtyInput} onChange={e => setAtacarejoMinQtyInput(e.target.value)} placeholder="—" />
                            <span className="text-xs text-gray-400 whitespace-nowrap shrink-0">un</span>
                          </div>
                          {getMarginFeedback(atacarejoPriceInput)}
                          {Number(atacarejoMinQtyInput || 0) > 0 && (
                            <p className="text-xs text-cyan-700 font-medium">
                              {formatAtacarejoReference(Number(atacarejoMinQtyInput || 0), Number(currentProduct.boxQuantity || 0), currentProduct.boxType)}
                            </p>
                          )}
                          <p className="text-[11px] text-gray-400">
                            Digite o valor por unidade da faixa escolhida. O sistema aplicará este valor automaticamente no PDV ao atingir a quantidade.
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* ── OUTROS ── */}
                    <div className="py-3 space-y-2">
                      <p className="text-[10px] font-black uppercase text-gray-400 tracking-widest">Outros</p>

                      {/* Kit */}
                      <div className="flex items-center gap-3">
                        <span className="w-24 sm:w-36 shrink-0 text-sm text-gray-600">Preço Kit/Combo (R$)</span>
                        <Input type="text" inputMode="numeric" className="h-8 flex-1 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red focus:border-mr-red transition-colors" value={kitPriceInput || ''} onChange={e => setKitPriceInput(formatCurrencyInput(e.target.value))} placeholder="0,00" />
                      </div>

                      {/* iFood */}
                      <div className="flex items-start gap-3">
                        <span className="w-24 sm:w-36 shrink-0 pt-2 text-sm text-gray-600">Preço iFood (R$)</span>
                        <div className="flex-1 space-y-2">
                          <div className="flex items-center gap-2">
                            <Input type="text" inputMode="numeric" className="h-8 flex-1 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-red-500 focus:border-red-500 transition-colors font-bold text-red-700" value={ifoodPriceInput || ''} onChange={e => setIfoodPriceInput(formatCurrencyInput(e.target.value))} placeholder="0,00" />
                            <button
                              type="button"
                              onClick={() => setShowIFoodCalc(!showIFoodCalc)}
                              className="h-8 text-[10px] font-bold text-red-600 hover:text-red-700 flex items-center gap-1 bg-red-50 px-2 rounded-md transition-colors border border-red-100 whitespace-nowrap"
                            >
                              <Calculator className="w-3 h-3" /> Calc.
                            </button>
                          </div>
                          {showIFoodCalc && (
                         <div className="bg-red-50/50 rounded-xl p-4 border border-red-100 mb-4 space-y-4 animate-in fade-in slide-in-from-top-2">
                           <div className="flex items-center justify-between">
                             <h4 className="text-xs font-bold text-red-700 uppercase tracking-wider flex items-center gap-2">
                               <Calculator className="w-4 h-4" />
                               Taxas iFood
                             </h4>
                           </div>

                           {/* Taxas fixas do plano */}
                           <div className="flex flex-wrap gap-2">
                             <span className="text-[10px] bg-red-100 text-red-700 rounded-md px-2 py-1 font-bold border border-red-200">Comissão 23%</span>
                             <span className="text-[10px] bg-red-100 text-red-700 rounded-md px-2 py-1 font-bold border border-red-200">Taxa Pgto 3,5%</span>
                             <span className="text-[10px] bg-gray-100 text-gray-600 rounded-md px-2 py-1 font-bold border border-gray-200">Total: 26,5%</span>
                           </div>

                           {ifoodPreview && (
                             <div className="bg-white p-3 rounded-xl border border-red-100 space-y-2 shadow-sm">
                               <div className="flex justify-between items-center border-b border-gray-100 pb-2">
                                 <span className="text-[10px] font-bold text-gray-400 uppercase">Preço de Venda (Loja)</span>
                                 <span className="text-xs font-bold text-gray-600">{formatCurrency(parseCurrency(sellPriceInput) || parseCurrency(buyPriceInput))}</span>
                               </div>

                               <div className="text-center py-1">
                                 <span className="text-[9px] text-red-500 font-black uppercase">Preço Sugerido no iFood</span>
                                 <div className="text-xl font-black text-red-700">{formatCurrency(ifoodPreview.suggested)}</div>
                               </div>

                               {/* Breakdown de taxas */}
                               <div className="bg-red-50/60 rounded-lg p-2 space-y-1">
                                 <div className="flex justify-between text-[9px]">
                                   <span className="text-gray-500">(-) Comissão iFood 23%</span>
                                   <span className="font-bold text-red-600">-{formatCurrency(ifoodPreview.commission)}</span>
                                 </div>
                                 <div className="flex justify-between text-[9px]">
                                   <span className="text-gray-500">(-) Taxa de Pagamento 3,5%</span>
                                   <span className="font-bold text-red-600">-{formatCurrency(ifoodPreview.paymentFee)}</span>
                                 </div>
                               </div>

                               <div className="bg-green-50 p-2 rounded-lg flex justify-between items-center">
                                 <span className="text-[9px] text-green-700 font-bold uppercase">Você Recebe:</span>
                                 <span className="text-sm font-black text-green-700">{formatCurrency(ifoodPreview.netValue)}</span>
                               </div>

                               <div className="flex justify-between items-center px-1">
                                 <span className="text-[9px] font-bold text-gray-500 uppercase">Seu Lucro Real:</span>
                                 <div className="text-right">
                                   <p className={`text-xs font-black ${ifoodPreview.profit > 0 ? 'text-blue-600' : 'text-red-500'}`}>
                                     {formatCurrency(ifoodPreview.profit)}
                                   </p>
                                   <p className="text-[8px] font-bold text-gray-400">Margem: {ifoodPreview.margin.toFixed(1)}%</p>
                                 </div>
                               </div>

                               <p className="text-[8px] text-gray-400 italic text-center border-t border-gray-100 pt-1">
                                 * Mensalidade R$ 150/mês se faturar acima de R$ 1.800/mês.
                               </p>
                             </div>
                           )}

                           <div className="flex gap-2 pt-2">
                             <Button
                               type="button"
                               className="flex-1 h-9 bg-red-600 hover:bg-red-700 text-white text-xs font-bold rounded-lg shadow-sm"
                               onClick={applyIFoodCalc}
                             >
                               Aplicar Sugestão
                             </Button>
                             <Button
                               type="button"
                               variant="outline"
                               className="h-9 px-3 text-xs font-bold rounded-lg border-gray-200 bg-white"
                               onClick={() => setShowIFoodCalc(false)}
                             >
                               Sair
                             </Button>
                           </div>
                         </div>
                       )}

                          {parseCurrency(ifoodPriceInput) > 0 && ifoodPreview && (
                            <div className="bg-red-50/40 rounded-xl px-3 py-2 space-y-1 border border-red-100">
                              <div className="flex justify-between text-[9px]">
                                <span className="text-gray-500">(-) Comissão 23% + Taxa 3,5%</span>
                                <span className="font-bold text-red-600">-{formatCurrency(ifoodPreview.commission + ifoodPreview.paymentFee)}</span>
                              </div>
                              <div className="flex justify-between">
                                <span className="text-[9px] text-green-700 font-bold uppercase">Você recebe:</span>
                                <span className="text-xs font-black text-green-700">{formatCurrency(ifoodPreview.netValue)}</span>
                              </div>
                              {parseCurrency(buyPriceInput) > 0 && (
                                <div className="flex justify-between text-[9px] border-t border-red-100 pt-1">
                                  <span className="text-gray-400">Lucro após taxas:</span>
                                  <span className={`font-bold ${ifoodPreview.profit > 0 ? 'text-blue-600' : 'text-red-500'}`}>
                                    {formatCurrency(ifoodPreview.profit)} ({ifoodPreview.margin.toFixed(1)}%)
                                  </span>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Promoção */}
                      <div className="flex items-start gap-3">
                        <div className="w-24 sm:w-36 shrink-0 flex items-center justify-between pt-2 pr-2">
                          <span className="text-sm text-gray-600 flex items-center gap-1.5">
                            <TrendingUp className="w-3.5 h-3.5" /> Promoção
                          </span>
                          <button
                            type="button"
                            onClick={() => setPromoActive(!promoActive)}
                            className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors focus:outline-none ${promoActive ? 'bg-amber-500' : 'bg-gray-200'}`}
                          >
                            <span className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${promoActive ? 'translate-x-5' : 'translate-x-1'}`} />
                          </button>
                        </div>
                        <div className="flex-1 space-y-1">
                          <Input
                            type="text"
                            inputMode="numeric"
                            className={`h-8 rounded-xl bg-white border-amber-200 focus:ring-amber-500 focus:border-amber-500 transition-colors font-bold ${promoActive ? 'text-amber-700' : 'text-gray-300'}`}
                            value={promoPriceInput || ''}
                            onChange={e => setPromoPriceInput(formatCurrencyInput(e.target.value))}
                            placeholder="Preço R$"
                            disabled={!promoActive}
                          />
                          {promoActive && getMarginFeedback(promoPriceInput)}
                          <p className="text-[9px] text-amber-600 font-medium italic">* Substitui o varejo no PDV.</p>
                        </div>
                      </div>
                    </div>
                  </div>
                  )}

                  {/* ── Tab 3: Kit/Combo ── */}
                  {formTab === 'kit' && (
                  <div className="space-y-4 bg-gray-50 p-6 rounded-3xl border border-gray-100">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div className={`p-2 rounded-lg ${isKit ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-gray-400'}`}>
                          <Package className="w-5 h-5" />
                        </div>
                        <div>
                          <h3 className="text-sm font-bold text-gray-900">Configuração de Kit / Combo</h3>
                          <p className="text-[10px] text-gray-500">Transforme este produto em um conjunto de outros itens</p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsKit(!isKit)}
                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${isKit ? 'bg-amber-500' : 'bg-gray-200'}`}
                      >
                        <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${isKit ? 'translate-x-6' : 'translate-x-1'}`} />
                      </button>
                    </div>

                    {isKit && (
                      <div className="space-y-4 animate-in fade-in slide-in-from-top-2">
                        <div className="relative">
                          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
                          <Input
                            placeholder="Buscar produtos para adicionar ao kit..."
                            className="pl-10 h-10 text-sm rounded-xl border-gray-200 bg-white"
                            value={kitSearch}
                            onChange={e => setKitSearch(e.target.value)}
                          />
                          {kitSearch && (
                            <div className="absolute z-50 left-0 right-0 top-full mt-1 bg-white rounded-xl shadow-xl border border-gray-100 overflow-hidden max-h-[200px] overflow-y-auto">
                              {products
                                .filter(p => p.id !== currentProduct.id && !p.isKit && p.name.toLowerCase().includes(kitSearch.toLowerCase()))
                                .map(p => (
                                  <button
                                    key={p.id}
                                    type="button"
                                    onClick={() => {
                                      if (!kitItems.find(item => item.productId === p.id)) {
                                        setKitItems([...kitItems, { productId: p.id, quantity: 1 }]);
                                      }
                                      setKitSearch('');
                                    }}
                                    className="w-full p-3 text-left hover:bg-amber-50 flex items-center justify-between border-b border-gray-50 last:border-0"
                                  >
                                    <div>
                                      <div className="text-sm font-bold">{p.name}</div>
                                      <div className="text-[10px] text-gray-500">Custo: {formatCurrency(p.buyPrice)}</div>
                                    </div>
                                    <Plus size={14} className="text-amber-600" />
                                  </button>
                                ))}
                            </div>
                          )}
                        </div>

                        <div className="space-y-2">
                          {kitItems.map(item => {
                            const product = products.find(p => p.id === item.productId);
                            if (!product) return null;
                            return (
                              <div key={item.productId} className="flex items-center gap-3 bg-white p-3 rounded-2xl border border-gray-100 shadow-sm">
                                <div className="flex-1">
                                  <div className="text-sm font-bold text-gray-800">{product.name}</div>
                                  <div className="text-[10px] text-gray-500">Custo Unit: {formatCurrency(product.buyPrice)}</div>
                                </div>
                                <div className="flex items-center gap-2 bg-gray-50 rounded-xl p-1">
                                  <button
                                    type="button"
                                    className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-white text-gray-500"
                                    onClick={() => setKitItems(kitItems.map(i => i.productId === item.productId ? { ...i, quantity: Math.max(1, i.quantity - 1) } : i))}
                                  >
                                    <Minus size={14} />
                                  </button>
                                  <span className="w-6 text-center text-xs font-bold">{item.quantity}</span>
                                  <button
                                    type="button"
                                    className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-white text-gray-500"
                                    onClick={() => setKitItems(kitItems.map(i => i.productId === item.productId ? { ...i, quantity: i.quantity + 1 } : i))}
                                  >
                                    <Plus size={14} />
                                  </button>
                                </div>
                                <button
                                  type="button"
                                  className="p-2 text-gray-300 hover:text-red-500"
                                  onClick={() => setKitItems(kitItems.filter(i => i.productId !== item.productId))}
                                >
                                  <Trash2 size={16} />
                                </button>
                              </div>
                            );
                          })}
                        </div>

                        {kitItems.length > 0 && (() => {
                          const kitCost = kitItems.reduce((acc, item) => {
                            const p = products.find(prod => prod.id === item.productId);
                            return acc + (p?.buyPrice || 0) * item.quantity;
                          }, 0);
                          const kitSell = parseCurrency(sellPriceInput) || 0;
                          const kitProfit = kitSell - kitCost;
                          const kitMargin = kitSell > 0 ? (kitProfit / kitSell) * 100 : 0;
                          return (
                            <div className="p-4 bg-amber-500 text-zinc-900 rounded-2xl shadow-lg shadow-amber-500/20 space-y-3">
                              {/* Custo */}
                              <div className="flex justify-between items-center">
                                <span className="text-xs font-bold uppercase opacity-80">Custo Total do Kit</span>
                                <span className="text-xl font-black">{formatCurrency(kitCost)}</span>
                              </div>
                              <Button
                                type="button"
                                size="sm"
                                className="w-full bg-white/20 hover:bg-white/30 text-white border-0 font-bold"
                                onClick={() => setBuyPriceInput(kitCost.toFixed(2).replace('.', ','))}
                              >
                                Usar como Preço de Custo
                              </Button>

                              {/* Separador */}
                              <div className="border-t border-white/20" />

                              {/* Preço de venda */}
                              <div>
                                <span className="text-xs font-bold uppercase opacity-80 block mb-1.5">Preço de Venda do Kit</span>
                                <div className="flex gap-2">
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    value={sellPriceInput || ''}
                                    onChange={e => setSellPriceInput(formatCurrencyInput(e.target.value))}
                                    placeholder="0,00"
                                    className="flex-1 h-10 px-3 rounded-xl bg-white/20 placeholder-white/50 text-white font-bold text-sm border border-white/30 focus:outline-none focus:bg-white/30"
                                  />
                                  <Button
                                    type="button"
                                    size="sm"
                                    className="h-10 px-3 bg-white/20 hover:bg-white/30 text-white border-0 font-bold text-xs whitespace-nowrap"
                                    onClick={() => {
                                      const suggested = kitCost * 1.3;
                                      setSellPriceInput(suggested.toFixed(2).replace('.', ','));
                                    }}
                                  >
                                    +30%
                                  </Button>
                                </div>
                                {kitSell > 0 && (
                                  <div className="flex justify-between mt-2 text-xs">
                                    <span className="opacity-70">Lucro</span>
                                    <span className={`font-black ${kitProfit >= 0 ? 'text-green-300' : 'text-red-300'}`}>
                                      {formatCurrency(kitProfit)} ({kitMargin.toFixed(1)}%)
                                    </span>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })()}
                      </div>
                    )}
                  </div>
                  )}

                  <div className="flex justify-end gap-3 pt-6 border-t border-gray-100 mt-auto sticky bottom-0 bg-white z-10 pb-2">
                    <Button type="button" variant="outline" className="h-12 px-6 rounded-xl border-gray-200 text-gray-600 hover:bg-gray-50" onClick={() => { setIsEditing(false); setImgSearch({ loading: false, results: [] }); }}>Cancelar</Button>
                    <Button type="submit" disabled={isSaving} className="h-12 px-8 rounded-xl bg-mr-red hover:bg-mr-red-dark text-white shadow-md shadow-gray-900/20">
                      {isSaving ? 'Salvando...' : 'Salvar Produto'}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          </motion.div>
        </motion.div>
        )}
      </AnimatePresence>

      <div key="list" className="animate-in fade-in duration-300">
        <div role="tablist" aria-label="Seções" className="mb-4 inline-flex max-w-full overflow-x-auto no-scrollbar gap-1 rounded-[14px] bg-[#e7e5df] p-1">
          {([
            { id: 'produtos', label: 'Produtos' },
            { id: 'categorias', label: 'Categorias' },
            { id: 'unidades', label: 'Unidades' },
            { id: 'embalagens', label: 'Embalagens' },
          ] as const).map(t => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={activeTab === t.id}
              onClick={() => changeTab(t.id)}
              className={`flex-shrink-0 h-[38px] px-4 rounded-[10px] text-sm whitespace-nowrap transition-colors ${
                activeTab === t.id
                  ? 'bg-white text-zinc-900 font-extrabold shadow-sm'
                  : 'text-stone-600 font-bold hover:text-zinc-900'
              }`}
            >{t.label}</button>
          ))}
          <button
            type="button"
            onClick={() => navigate('/painel/estoque')}
            className="flex-shrink-0 h-[38px] px-4 rounded-[10px] text-sm font-bold whitespace-nowrap text-stone-600 hover:text-zinc-900 transition-colors"
          >Estoque</button>
        </div>
        <Card className="rounded-[22px] overflow-hidden">
          {activeTab === 'produtos' && (
          <div className="px-3 sm:px-[18px] py-3.5 border-b border-[#f0eee9] space-y-3">
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 sm:gap-3">
                      <div className="relative w-full sm:max-w-[440px]">
                        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-[18px] w-[18px] text-stone-500" />
                        <Input
                          aria-label="Buscar produtos"
                          placeholder="Buscar por nome, categoria ou código"
                          className="pl-11 h-11 border-transparent bg-[#f4f3ef] focus-visible:bg-white"
                          value={search || ''}
                          onChange={(e) => setSearch(e.target.value)}
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handleOpenShareSelected}
                        className={`self-start sm:self-auto shrink-0 h-[38px] px-3.5 rounded-[10px] border transition-all flex items-center gap-1.5 whitespace-nowrap text-[13px] font-extrabold ${
                          selectedProductIds.size > 0
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                            : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                        }`}
                        title="Gera card com imagem e preço para o WhatsApp do cliente"
                      >
                        <MessageCircle className={`w-4 h-4 ${selectedProductIds.size > 0 ? 'text-white' : 'text-emerald-600'}`} />
                        <span>Card WhatsApp</span>
                        {selectedProductIds.size > 0 && (
                          <span className="ml-1 px-1.5 py-0.2 rounded-full bg-white text-emerald-900 text-[11px] font-black">
                            {selectedProductIds.size}
                          </span>
                        )}
                      </button>
                      {activePromoCount > 0 && (
                        <button
                          type="button"
                          onClick={handleDisableAllPromotions}
                          disabled={isDisablingPromotions}
                          className="self-start sm:self-auto sm:ml-auto shrink-0 h-[38px] px-3.5 rounded-[10px] border border-red-200 bg-white text-[13px] font-extrabold text-red-700 hover:bg-red-50 transition-colors disabled:opacity-50 whitespace-nowrap"
                          title="Desativa a promoção de todos os produtos de uma vez"
                        >
                          {isDisablingPromotions ? 'Desativando...' : `Desativar promoções (${activePromoCount})`}
                        </button>
                      )}
                    </div>

                    <div className="flex overflow-x-auto gap-1.5 pb-0.5 no-scrollbar">
                      <button
                        type="button"
                        onClick={() => setSelectedCategory('Todos')}
                        className={`shrink-0 h-[34px] px-3.5 rounded-full text-[13px] font-extrabold transition-colors whitespace-nowrap border ${
                          selectedCategory === 'Todos'
                            ? 'bg-zinc-900 text-stone-50 border-zinc-900'
                            : 'bg-white text-zinc-900 border-[#e7e5df] hover:bg-[#f4f3ef]'
                        }`}
                      >
                        Todos
                      </button>
                      <button
                        type="button"
                        aria-pressed={filterPromo}
                        onClick={() => setFilterPromo(v => !v)}
                        className={`shrink-0 h-[34px] px-3.5 rounded-full text-[13px] font-extrabold transition-colors whitespace-nowrap border ${
                          filterPromo
                            ? 'bg-amber-500 text-zinc-900 border-amber-500'
                            : 'bg-amber-50 text-zinc-900 border-amber-300 hover:bg-amber-100'
                        }`}
                      >
                        Promoção
                      </button>
                      {categories.filter(cat => cat.name?.trim()).map(cat => (
                        <button
                          type="button"
                          key={cat.id}
                          onClick={() => setSelectedCategory(cat.name)}
                          className={`shrink-0 h-[34px] px-3.5 rounded-full text-[13px] font-extrabold transition-colors whitespace-nowrap border ${
                            selectedCategory === cat.name
                              ? 'bg-zinc-900 text-stone-50 border-zinc-900'
                              : 'bg-white text-zinc-900 border-[#e7e5df] hover:bg-[#f4f3ef]'
                          }`}
                        >
                          {cat.name}
                        </button>
                      ))}
                    </div>
              </div>
              )}
              {activeTab === 'produtos' && (
                <>
                <div className="hidden sm:grid grid-cols-[56px_1fr_150px_84px] lg:grid-cols-[56px_minmax(170px,2.2fr)_1fr_1fr_1.3fr_110px] xl:grid-cols-[0.6fr_2.6fr_1.2fr_0.9fr_1.9fr_0.9fr_1.4fr_128px] gap-2 lg:gap-3 px-3 lg:px-5 py-2.5 text-[11px] font-extrabold tracking-wider text-stone-600 uppercase bg-[#f4f3ef]">
                  <div 
                    className="flex items-center gap-1.5 cursor-pointer select-none py-1 -my-1 pr-1 group/chk"
                    onClick={(e) => {
                      e.stopPropagation();
                      const allSelected = filteredProducts.length > 0 && filteredProducts.every(p => selectedProductIds.has(p.id));
                      if (allSelected) {
                        setSelectedProductIds(new Set());
                      } else {
                        setSelectedProductIds(new Set(filteredProducts.map(p => p.id)));
                      }
                    }}
                    title="Selecionar / Desmarcar todos"
                  >
                    <div 
                      className={`w-5 h-5 rounded-md border flex items-center justify-center transition-colors shrink-0 ${
                        filteredProducts.length > 0 && filteredProducts.every(p => selectedProductIds.has(p.id))
                          ? 'bg-emerald-600 border-emerald-600 text-white shadow-sm'
                          : 'border-zinc-300 bg-white group-hover/chk:border-emerald-500 hover:border-emerald-500'
                      }`}
                    >
                      {filteredProducts.length > 0 && filteredProducts.every(p => selectedProductIds.has(p.id)) && (
                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                      )}
                    </div>
                    <span className="group-hover/chk:text-zinc-900">Cód</span>
                  </div>
                  <div>Produto</div>
                  <div className="hidden xl:block">Categoria</div>
                  <div className="hidden lg:block">Embalagem</div>
                  <div className="hidden lg:block">Estoque</div>
                  <div className="hidden xl:block">Custo</div>
                  <div>
                    <span className="xl:hidden">Custo / Preço</span>
                    <span className="hidden xl:inline">Preço</span>
                  </div>
                  <div className="text-right">Ações</div>
                </div>

                <div key={deferredSearch} className="relative w-full" style={{ height: `${rowVirtualizer.getTotalSize()}px` }}>
                  {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                    const product = filteredProducts[virtualRow.index];
                    if (!product) return null;
                    return (
                      <div
                        key={virtualRow.key}
                        data-index={virtualRow.index}
                        ref={rowVirtualizer.measureElement}
                        className="absolute top-0 left-0 w-full"
                        style={{ transform: `translateY(${virtualRow.start}px)` }}
                      >
                        {isMobile ? (
                          <ProductRowMobile
                            product={product}
                            productById={productById}
                            onEdit={handleEditRef}
                            onEditModal={handleEditModalRef}
                            onEditPrice={handleEditPriceRef}
                            onDelete={handleDeleteRef}
                            onPrintA4={handlePrintA4Ref}
                            onSharePrice={handleSharePriceRef}
                            isSelected={selectedProductIds.has(product.id)}
                            onToggleSelect={handleToggleSelectRef}
                          />
                        ) : (
                          <ProductRowDesktop
                            product={product}
                            productById={productById}
                            onEdit={handleEditRef}
                            onEditModal={handleEditModalRef}
                            onEditPrice={handleEditPriceRef}
                            onDelete={handleDeleteRef}
                            onPrintA4={handlePrintA4Ref}
                            onSharePrice={handleSharePriceRef}
                            isSelected={selectedProductIds.has(product.id)}
                            onToggleSelect={handleToggleSelectRef}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>

                {filteredProducts.length === 0 && (
                  (!syncReady && products.length === 0) ? (
                    <div className="divide-y divide-gray-50">
                      {Array.from({ length: 8 }).map((_, i) => (
                        <div key={i} className="flex items-center gap-3 px-4 py-3">
                          <Skeleton className="h-10 w-10 rounded-xl shrink-0" />
                          <div className="flex-1 space-y-2">
                            <Skeleton className="h-3 w-40" />
                            <Skeleton className="h-3 w-24" />
                          </div>
                          <Skeleton className="h-3 w-16" />
                          <Skeleton className="h-3 w-16" />
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="px-6 py-12 text-center text-gray-400">
                      <Package className="w-12 h-12 mx-auto mb-3 opacity-20" />
                      <p className="text-lg">Nenhum produto encontrado.</p>
                    </div>
                  )
                )}
              </>
              )}

              {activeTab === 'categorias' && (
                <div className="p-6 grid grid-cols-1 md:grid-cols-3 gap-6">
                  <div className="md:col-span-1">
                    <div className="rounded-2xl border border-gray-100 bg-white">
                      <div className="p-5 border-b border-gray-100 bg-gray-50/50 rounded-t-2xl">
                        <div className="flex items-center justify-between">
                          <div className="font-black text-gray-800">
                            {editingCategoryId ? 'Editar Categoria' : 'Nova Categoria'}
                          </div>
                          {editingCategoryId && (
                            <Button variant="outline" className="h-9 rounded-xl border-gray-200 text-gray-700" onClick={handleCancelEditCategory}>
                              Cancelar
                            </Button>
                          )}
                        </div>
                      </div>
                      <form onSubmit={handleSaveCategory} className="p-5 space-y-4">
                        <div className="space-y-2">
                          <label className="text-sm font-semibold text-gray-700">Nome *</label>
                          <Input className="h-12 rounded-xl bg-gray-50 border-gray-200" value={newCategoryName} onChange={e => setNewCategoryName(e.target.value)} required />
                        </div>
                        <div className="space-y-2">
                          <label className="text-sm font-semibold text-gray-700">Descrição</label>
                          <Input className="h-12 rounded-xl bg-gray-50 border-gray-200" value={newCategoryDesc} onChange={e => setNewCategoryDesc(e.target.value)} />
                        </div>
                        <Button type="submit" className="w-full h-12 rounded-xl bg-mr-red hover:bg-mr-red-dark text-white font-bold">
                          {editingCategoryId ? 'Salvar' : 'Adicionar'}
                        </Button>
                      </form>
                    </div>
                  </div>
                  <div className="md:col-span-2">
                    <div className="rounded-2xl border border-gray-100 bg-white overflow-hidden">
                      <div className="p-5 border-b border-gray-100 bg-gray-50/50 font-black text-gray-800">
                        Categorias Cadastradas
                      </div>
                      <div className="p-0">
                        {categories.length > 0 ? (
                          <ul className="divide-y divide-gray-100">
                            {categories.map(category => (
                              <li key={category.id} className="p-4 flex items-center justify-between hover:bg-gray-50 transition-colors">
                                <div>
                                  <p className="font-semibold text-gray-900">{category.name}</p>
                                  {category.description && <p className="text-sm text-gray-500">{category.description}</p>}
                                </div>
                                <div className="flex gap-1">
                                  <Button variant="ghost" size="icon" onClick={() => handleEditCategory(category)} className="text-blue-500 hover:text-blue-700 hover:bg-blue-50">
                                    <Edit className="w-5 h-5" />
                                  </Button>
                                  <Button variant="ghost" size="icon" onClick={() => handleDeleteCategory(category.id)} className="text-red-500 hover:text-red-700 hover:bg-red-50">
                                    <Trash2 className="w-5 h-5" />
                                  </Button>
                                </div>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <div className="p-8 text-center text-gray-500">Nenhuma categoria cadastrada.</div>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="md:col-span-3">
                    <CategoryOrderCard categories={categories} />
                  </div>
                </div>
              )}

              {activeTab === 'unidades' && (
                <div className="p-6 grid grid-cols-1 md:grid-cols-3 gap-6">
                  <div className="md:col-span-1">
                    <div className="rounded-2xl border border-gray-100 bg-white">
                      <div className="p-5 border-b border-gray-100 bg-gray-50/50">
                        <div className="flex items-center justify-between">
                          <div className="font-black text-gray-800">
                            {editingUnitId ? 'Editar Unidade' : 'Nova Unidade'}
                          </div>
                          {editingUnitId && (
                            <Button variant="outline" className="h-9 rounded-xl border-gray-200 text-gray-700" onClick={handleCancelEditUnit}>
                              Cancelar
                            </Button>
                          )}
                        </div>
                      </div>
                      <form onSubmit={handleSaveUnit} className="p-5 space-y-4">
                        <div className="space-y-2">
                          <label className="text-sm font-semibold text-gray-700">Nome *</label>
                          <Input className="h-12 rounded-xl bg-gray-50 border-gray-200" value={newUnitName} onChange={e => setNewUnitName(e.target.value)} required />
                        </div>
                        <div className="space-y-2">
                          <label className="text-sm font-semibold text-gray-700">Abreviação *</label>
                          <Input className="h-12 rounded-xl bg-gray-50 border-gray-200" value={newUnitAbbr} onChange={e => setNewUnitAbbr(e.target.value)} required />
                        </div>
                        <Button type="submit" className="w-full h-12 rounded-xl bg-mr-red hover:bg-mr-red-dark text-white font-bold">
                          {editingUnitId ? 'Salvar' : 'Adicionar'}
                        </Button>
                      </form>
                    </div>
                  </div>
                  <div className="md:col-span-2">
                    <div className="rounded-2xl border border-gray-100 bg-white overflow-hidden">
                      <div className="p-5 border-b border-gray-100 bg-gray-50/50 font-black text-gray-800">
                        Unidades Cadastradas
                      </div>
                      <div className="p-0">
                        {units.length > 0 ? (
                          <ul className="divide-y divide-gray-100">
                            {units.map(unit => (
                              <li key={unit.id} className="p-4 flex items-center justify-between hover:bg-gray-50 transition-colors">
                                <div>
                                  <p className="font-semibold text-gray-900">{unit.name}</p>
                                  <p className="text-sm text-gray-500">{unit.abbreviation}</p>
                                </div>
                                <div className="flex gap-1">
                                  <Button variant="ghost" size="icon" onClick={() => handleEditUnit(unit)} className="text-blue-500 hover:text-blue-700 hover:bg-blue-50">
                                    <Edit className="w-5 h-5" />
                                  </Button>
                                  <Button variant="ghost" size="icon" onClick={() => handleDeleteUnit(unit.id)} className="text-red-500 hover:text-red-700 hover:bg-red-50">
                                    <Trash2 className="w-5 h-5" />
                                  </Button>
                                </div>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <div className="p-8 text-center text-gray-500">Nenhuma unidade cadastrada.</div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'embalagens' && (
                <div className="p-6 grid grid-cols-1 md:grid-cols-3 gap-6">
                  <div className="md:col-span-1 space-y-4">
                    <div className="rounded-2xl border border-gray-100 bg-white">
                      <div className="p-5 border-b border-gray-100 bg-gray-50/50 rounded-t-2xl">
                        <div className="font-black text-gray-800">Nova Embalagem</div>
                      </div>
                      <div className="p-5 space-y-4">
                        <div className="space-y-2">
                          <label className="text-sm font-semibold text-gray-700">Nome *</label>
                          <Input
                            className="h-12 rounded-xl bg-gray-50 border-gray-200"
                            placeholder="Ex: Fardo, Caixa, Pack..."
                            value={newPkgLabel}
                            onChange={e => setNewPkgLabel(e.target.value)}
                            onKeyDown={e => e.key === 'Enter' && handleAddGlobalPkg()}
                          />
                        </div>
                        <div className="space-y-2">
                          <label className="text-sm font-semibold text-gray-700">Quantidade (UN)</label>
                          <Input
                            type="number" min="1"
                            className="h-12 rounded-xl bg-gray-50 border-gray-200"
                            value={newPkgQty}
                            onChange={e => setNewPkgQty(e.target.value)}
                            onKeyDown={e => e.key === 'Enter' && handleAddGlobalPkg()}
                          />
                        </div>
                        <Button
                          onClick={handleAddGlobalPkg}
                          disabled={!newPkgLabel.trim()}
                          className="w-full h-12 rounded-xl bg-mr-red hover:bg-mr-red-dark text-white font-bold"
                        >
                          Adicionar
                        </Button>
                      </div>
                    </div>
                    <div className="rounded-2xl border border-orange-100 bg-orange-50 p-5 space-y-3">
                      <p className="text-sm font-bold text-orange-800">Aplicar a todos os produtos</p>
                      <p className="text-xs text-orange-700">Substitui as embalagens de todos os produtos pelas embalagens globais definidas aqui.</p>
                      <Button
                        onClick={handleApplyPkgsToAll}
                        disabled={isApplyingPkgs}
                        className="w-full h-10 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-bold text-sm"
                      >
                        {isApplyingPkgs ? 'Aplicando...' : 'Aplicar a Todos'}
                      </Button>
                    </div>
                  </div>
                  <div className="md:col-span-2">
                    <div className="rounded-2xl border border-gray-100 bg-white overflow-hidden">
                      <div className="p-5 border-b border-gray-100 bg-gray-50/50 font-black text-gray-800">
                        Embalagens Globais
                      </div>
                      <div className="p-0">
                        {globalPkgs.length > 0 ? (
                          <ul className="divide-y divide-gray-100">
                            {globalPkgs.map(pkg => (
                              <li key={pkg.id} className="p-4 flex items-center gap-3">
                                {pkg.id === 'un' ? (
                                  <div className="flex-1 font-semibold text-gray-400">{pkg.label}</div>
                                ) : (
                                  <input
                                    key={pkg.id + '-' + pkg.label}
                                    defaultValue={pkg.label}
                                    onBlur={e => handleUpdateGlobalPkgLabel(pkg.id, e.target.value)}
                                    onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                                    className="flex-1 h-9 px-2 rounded-xl border border-transparent hover:border-gray-200 focus:border-orange-400 focus:ring-1 focus:ring-orange-300 font-semibold text-gray-900 bg-transparent focus:bg-white outline-none transition-all text-sm"
                                    title="Clique para renomear"
                                  />
                                )}
                                <div className="flex items-center gap-2">
                                  <Input
                                    type="number" min="1"
                                    className="h-9 w-20 rounded-xl text-center text-sm border-gray-200"
                                    value={pkg.qty}
                                    onChange={e => handleUpdateGlobalPkgQty(pkg.id, parseInt(e.target.value) || 1)}
                                  />
                                  <span className="text-sm text-gray-500">UN</span>
                                </div>
                                {pkg.id !== 'un' && (
                                  <Button
                                    variant="ghost" size="icon"
                                    onClick={() => handleDeleteGlobalPkg(pkg.id)}
                                    className="text-red-500 hover:text-red-700 hover:bg-red-50"
                                  >
                                    <Trash2 className="w-5 h-5" />
                                  </Button>
                                )}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <div className="p-8 text-center text-gray-500">Nenhuma embalagem cadastrada.</div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </Card>
          </div>

      <AnimatePresence>
        {productToDelete && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[100] flex items-center justify-center p-4"
          >
            <motion.div 
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.9, y: 20 }}
              className="bg-white rounded-3xl p-8 max-w-sm w-full text-center shadow-2xl"
            >
              <div className="w-20 h-20 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-6">
                <Trash2 className="w-10 h-10 text-red-600" />
              </div>
              <h2 className="text-2xl font-bold text-gray-800 mb-2">Excluir Produto?</h2>
              <p className="text-gray-500 mb-8">Esta ação não pode ser desfeita. O produto será removido permanentemente do seu catálogo.</p>
              <div className="flex gap-3">
                <Button 
                  variant="outline" 
                  className="flex-1 h-12 rounded-xl font-semibold border-gray-200 text-gray-600 hover:bg-gray-50"
                  onClick={() => setProductToDelete(null)}
                >
                  Cancelar
                </Button>
                <Button 
                  className="flex-1 h-12 rounded-xl font-semibold bg-red-600 hover:bg-red-700 text-white"
                  onClick={confirmDelete}
                >
                  Sim, Excluir
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AdminAuthModal
        isOpen={pendingAuthAction !== null}
        onClose={() => setPendingAuthAction(null)}
        onSuccess={async () => {
          if (!pendingAuthAction) return;

          if (pendingAuthAction.type === 'deleteProduct') {
            await deleteProduct(pendingAuthAction.id);
          } else if (pendingAuthAction.type === 'deleteCategory') {
            await deleteCategory(pendingAuthAction.id);
            setCategories(getCategories().sort((a, b) => a.name.localeCompare(b.name)));
            if (editingCategoryId === pendingAuthAction.id) handleCancelEditCategory();
          } else if (pendingAuthAction.type === 'deleteUnit') {
            await deleteUnit(pendingAuthAction.id);
            setUnits(getUnits());
            if (editingUnitId === pendingAuthAction.id) handleCancelEditUnit();
          }

          setPendingAuthAction(null);
        }}
        title="Autorização Gerencial"
        message="Para excluir dados do cadastro de produtos, informe a senha gerencial ou a senha de um administrador/gerente."
        actionLabel={
          pendingAuthAction?.type === 'deleteProduct'
            ? 'Excluir Produto'
            : pendingAuthAction?.type === 'deleteCategory'
              ? 'Excluir Categoria'
              : 'Excluir Unidade'
        }
        actionDetails={
          pendingAuthAction?.type === 'deleteProduct'
            ? 'Exclusao de produto do catalogo.'
            : pendingAuthAction?.type === 'deleteCategory'
              ? 'Exclusao de categoria de produtos.'
              : 'Exclusao de unidade de medida.'
        }
        actionLocation="Produtos"
      />

      {/* Pop-up de edição rápida de preços */}
      <QuickPriceModal
        product={quickPriceProduct}
        isOpen={!!quickPriceProduct}
        onClose={() => setQuickPriceProduct(null)}
        onSaved={() => {
          setProducts(getProducts());
        }}
      />

      {/* Overlay de edição com ProductForm completo */}
      {iframeEditId && createPortal(
        <div className="fixed inset-0 z-[200] bg-black/60 flex items-center justify-center p-3 sm:p-6 md:p-10">
          {/* max-w-6xl: largura suficiente para o iframe passar do breakpoint lg (1024px)
              e o formulário renderizar em duas colunas, igual à página cheia */}
          <div className="relative w-full max-w-6xl h-[calc(100vh-24px)] sm:h-[calc(100vh-48px)] md:h-[calc(100vh-80px)] max-h-[900px] flex flex-col">
            <div className="w-full flex-1 min-h-0 bg-white rounded-2xl shadow-2xl flex flex-col overflow-hidden">
              {/* Barra de topo com botão fechar */}
              <div className="flex items-center justify-end px-4 pt-3 pb-2 shrink-0">
                <button
                  onClick={() => setIframeEditId(null)}
                  title="Fechar"
                  className="bg-gray-100 hover:bg-gray-200 rounded-full p-1.5 transition-colors"
                >
                  <X className="w-4 h-4 text-gray-600" />
                </button>
              </div>
              {/* Iframe com padding lateral e inferior — overflow-x-hidden elimina scrollbar horizontal */}
              <div className="flex-1 min-h-0 px-4 pb-4 overflow-x-hidden">
                <iframe
                  key={iframeEditId}
                  src={`/painel/produto-modal/${iframeEditId}`}
                  className="w-full h-full border-0 rounded-xl"
                  title="Editar produto"
                />
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Barra flutuante de produtos selecionados para Card WhatsApp */}
      {selectedProductIds.size > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 bg-zinc-950/95 border border-zinc-700/80 backdrop-blur-md text-white px-4 py-3 rounded-2xl shadow-2xl flex items-center gap-3 animate-in fade-in slide-in-from-bottom-5">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
            <span className="text-xs sm:text-sm font-black whitespace-nowrap">
              {selectedProductIds.size} {selectedProductIds.size === 1 ? 'bebida selecionada' : 'bebidas selecionadas'}
            </span>
          </div>

          <button
            type="button"
            onClick={handleOpenShareSelected}
            className="px-4 py-2 bg-gradient-to-r from-emerald-500 to-green-600 hover:from-emerald-400 hover:to-green-500 text-white font-black text-xs rounded-xl shadow-lg shadow-emerald-600/30 flex items-center gap-1.5 transition-all active:scale-95 whitespace-nowrap"
          >
            <MessageCircle className="w-4 h-4" />
            <span>Gerar Card WhatsApp</span>
          </button>

          <button
            type="button"
            onClick={() => setSelectedProductIds(new Set())}
            className="px-2 py-1.5 text-zinc-400 hover:text-white text-xs font-bold transition-colors"
          >
            Limpar
          </button>
        </div>
      )}

      {/* Modal Gerador de Card de Preços para WhatsApp */}
      <SharePriceCardModal
        isOpen={isShareCardModalOpen}
        onClose={() => setIsShareCardModalOpen(false)}
        initialProducts={productsForShareCard}
        allProducts={products}
      />

    </div>
  );
}
