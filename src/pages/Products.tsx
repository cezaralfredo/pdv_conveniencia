import React, { useState, useEffect, useMemo, useDeferredValue, useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { getProducts, savePackagesConfigOnly, disableAllPromotions, deleteProduct, Product, getCategories, saveCategories, deleteCategory, Category, getUnits, saveUnits, deleteUnit, Unit, getRoles, getCurrentUser, getCompanySettings, apiFetch, isInitialSyncComplete, ensureProductImagesLoaded } from '@/store/data';
import { Skeleton } from '@/components/ui/skeleton';
import { useDataSync } from '@/hooks/useDataSync';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/card';
import { AdminAuthModal } from '@/components/AdminAuthModal';
import { CategoryOrderCard } from '@/components/CategoryOrderCard';
import { QuickPriceModal } from '@/components/QuickPriceModal';
import { SharePriceCardModal } from '@/components/SharePriceCardModal';
import { Plus, Search, Edit, Trash2, Package, Image as ImageIcon, Minimize2, Printer, DollarSign, MessageCircle, Check } from 'lucide-react';
import { formatCurrency, formatStockDisplay, matchesSearch } from '@/lib/utils';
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

  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.innerWidth < 640);
  const [products, setProducts] = useState<Product[]>(() => getProducts());
  const [categories, setCategories] = useState<Category[]>(() => getCategories().sort((a, b) => a.name.localeCompare(b.name)));
  const [units, setUnits] = useState<Unit[]>(() => getUnits());
  const [syncReady, setSyncReady] = useState(isInitialSyncComplete());
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('Todos');
  const [filterPromo, setFilterPromo] = useState(false);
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
  const [isApplyingPkgs, setIsApplyingPkgs] = useState(false);

  const [compressProgress, setCompressProgress] = useState<{ current: number; total: number } | null>(null);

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

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 640);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    setProducts(getProducts());
    setCategories(getCategories().sort((a, b) => a.name.localeCompare(b.name)));
    setUnits(getUnits());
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
    setGlobalPkgs(parseGlobalPkgs(getCompanySettings().packagesGlobalConfig));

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
  }, []));

  useEffect(() => {
    const onSync = () => setSyncReady(true);
    window.addEventListener('initialSyncComplete', onSync);
    return () => window.removeEventListener('initialSyncComplete', onSync);
  }, []);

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
    let result = products;

    if (selectedCategory !== 'Todos') {
      result = result.filter(p => p.category === selectedCategory);
    }

    if (filterPromo) {
      result = result.filter(p => p.promoActive && p.promoPrice > 0);
    }

    if (deferredSearch.trim()) {
      const q = deferredSearch.trim();
      result = result.filter(p => 
        matchesSearch([p.name, p.category], q) ||
        String(p.code || '').includes(q) ||
        p.barcode?.includes(q)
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
