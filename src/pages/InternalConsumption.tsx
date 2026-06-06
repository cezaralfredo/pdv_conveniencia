import React, { useState, useEffect, useMemo } from 'react';
import { getProducts, saveProducts, Product, SaleItem, getInternalConsumptions, saveInternalConsumptions, InternalConsumption, apiFetch, loadHistoricalData } from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle, CardFooter } from '@/components/ui/card';
import { AdminAuthModal } from '@/components/AdminAuthModal';
import { Search, Plus, Minus, Trash2, CheckCircle2, Package, X, Coffee, History, ArrowLeft, Edit, DollarSign } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useNavigate } from 'react-router-dom';
import { formatCurrency, formatProductDisplay, getDisplayPrice, generateId } from '@/lib/utils';
import { saveCashFlow, getCashFlow, getCurrentRegister, CashRegister } from '@/store/data';
import { CreditCard, Wallet, Banknote, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';

export default function InternalConsumptionPage() {
  const navigate = useNavigate();
  const [view, setView] = useState<'register' | 'history'>('register');
  const [displayMode, setDisplayMode] = useState<'grid' | 'list'>('list');
  const [products, setProducts] = useState<Product[]>([]);
  const [consumptions, setConsumptions] = useState<InternalConsumption[]>([]);
  const [currentRegister, setCurrentRegister] = useState<CashRegister | null>(null);
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('Todos');
  const [cart, setCart] = useState<SaleItem[]>([]);
  const [reason, setReason] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'Pix' | 'Dinheiro' | 'Cartão' | 'Pendente'>('Pendente');
  const [priceType, setPriceType] = useState<'cost' | 'sale' | 'promo'>('cost');
  const [isCompleted, setIsCompleted] = useState(false);
  const [isMobileCartOpen, setIsMobileCartOpen] = useState(false);
  const [editingConsumption, setEditingConsumption] = useState<InternalConsumption | null>(null);
  const [pendingDeleteConsumption, setPendingDeleteConsumption] = useState<InternalConsumption | null>(null);

  useEffect(() => {
    void loadHistoricalData(['cashflow']);
    setProducts(getProducts());
    setConsumptions(getInternalConsumptions());
    setCurrentRegister(getCurrentRegister());
  }, []);

  const syncEvents = useMemo(() => ['productsUpdated', 'consumptionsUpdated', 'registersUpdated'], []);
  useDataSync(syncEvents, () => {
    setProducts(getProducts());
    setConsumptions(getInternalConsumptions());
    setCurrentRegister(getCurrentRegister());
  });

  const categories = useMemo(() => ['Todos', ...Array.from(new Set(products.map(p => p.category))).sort((a, b) => String(a).localeCompare(String(b)))], [products]);

  const filteredProducts = useMemo(() => products.filter(p => {
    const matchesSearch = (p.name || '').toLowerCase().includes(search.toLowerCase()) || p.barcode?.includes(search);
    const matchesCategory = selectedCategory === 'Todos' || p.category === selectedCategory;
    return matchesSearch && matchesCategory;
  }), [products, search, selectedCategory]);

  const addToCart = (product: Product) => {
    if (product.stock <= 0) {
      toast.warning('Produto sem estoque!');
      return;
    }
    
    const existing = cart.find(item => item.productId === product.id);
    if (existing) {
      if (existing.quantity >= product.stock) {
        toast.warning('Quantidade máxima em estoque atingida!');
        return;
      }
      setCart(cart.map(item => 
        item.productId === product.id 
          ? { ...item, quantity: item.quantity + 1 } 
          : item
      ));
    } else {
      const effectivePrice = priceType === 'sale'
        ? product.sellPrice
        : priceType === 'promo' && product.promoActive && product.promoPrice && product.promoPrice > 0
          ? product.promoPrice
          : product.buyPrice;
      setCart([...cart, {
        id: generateId(),
        productId: product.id,
        code: product.code,
        name: product.name,
        price: effectivePrice,
        quantity: 1,
        imageUrl: product.imageUrl
      }]);
    }
  };

  const updateQuantity = (productId: string, delta: number) => {
    const product = products.find(p => p.id === productId);
    if (!product) return;

    setCart(cart.map(item => {
      if (item.productId === productId) {
        const newQuantity = item.quantity + delta;
        if (newQuantity > product.stock) {
          toast.warning('Quantidade máxima em estoque atingida!');
          return item;
        }
        return newQuantity > 0 ? { ...item, quantity: newQuantity } : item;
      }
      return item;
    }).filter(item => item.quantity > 0));
  };

  const removeFromCart = (productId: string) => {
    setCart(cart.filter(item => item.productId !== productId));
  };

  // For internal consumption, we usually consider the cost price (buyPrice)
  const totalCost = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
  const totalPrice = cart.reduce((sum, item) => {
    const product = products.find(p => p.id === item.productId);
    return sum + ((product?.sellPrice || item.price) * item.quantity);
  }, 0);
  const totalItems = cart.reduce((sum, item) => sum + item.quantity, 0);

  const activeTotal = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);

  const handleRegister = () => {
    if (cart.length === 0) {
      toast.warning('Adicione itens para registrar o consumo.');
      return;
    }

    if (!reason.trim()) {
      toast.warning('Por favor, informe o motivo do consumo.');
      return;
    }

    if (paymentMethod !== 'Pendente' && !currentRegister) {
      if (window.confirm('O caixa não está aberto. Deseja registrar este consumo como pago e criar o registro de caixa retroativamente quando o caixa for aberto?')) {
        // Continue but it won't be linked to currentRegister
      } else {
        return;
      }
    }

    // Update stock
    let updatedProducts = [...products];

    // If editing, first revert the old stock
    if (editingConsumption) {
      updatedProducts = updatedProducts.map(p => {
        const oldItem = editingConsumption.items.find(item => item.productId === p.id);
        if (oldItem) {
          return { ...p, stock: p.stock + oldItem.quantity };
        }
        return p;
      });
    }

    // Captura estoque anterior para cada item do carrinho (antes do decremento)
    const stockBefore: Record<string, number> = {};
    cart.forEach(cartItem => {
      const p = updatedProducts.find(pr => pr.id === cartItem.productId);
      if (p) stockBefore[cartItem.productId!] = p.stock;
    });

    // Then apply the new stock
    updatedProducts = updatedProducts.map(p => {
      const cartItem = cart.find(item => item.productId === p.id);
      if (cartItem) {
        return { ...p, stock: p.stock - cartItem.quantity };
      }
      return p;
    });

    saveProducts(updatedProducts);
    setProducts(updatedProducts);

    // Save consumption record
    const currentConsumptions = getInternalConsumptions();
    let updatedConsumptions;
    const finalConsumptionId = editingConsumption ? editingConsumption.id : generateId();

    const newConsumption: InternalConsumption = {
      id: finalConsumptionId,
      date: new Date().toISOString(),
      items: cart,
      reason,
      totalCost,
      totalPrice: activeTotal,
      paymentMethod: paymentMethod === 'Pendente' ? undefined : paymentMethod as any,
      registerId: currentRegister?.id
    };

    if (editingConsumption) {
      updatedConsumptions = currentConsumptions.map(c => 
        c.id === editingConsumption.id ? newConsumption : c
      );
    } else {
      updatedConsumptions = [...currentConsumptions, newConsumption];
    }
    
    saveInternalConsumptions(updatedConsumptions);
    setConsumptions(updatedConsumptions);

    // Registra movimentações de estoque (consumo) — best-effort, não bloqueia o fluxo
    if (!editingConsumption) {
      const movements = cart
        .filter(item => item.productId && stockBefore[item.productId] !== undefined)
        .map(item => {
          const prev = stockBefore[item.productId!];
          return {
            productId:    item.productId,
            productName:  item.name,
            type:        'consumption',
            quantity:    -item.quantity,
            previousStock: prev,
            newStock:    Math.round((prev - item.quantity) * 1000) / 1000,
            unitCost:    item.price,
            totalCost:   Math.round(item.price * item.quantity * 100) / 100,
            reason:      reason || 'Consumo interno',
            referenceId: finalConsumptionId,
          };
        });
      if (movements.length > 0) {
        apiFetch('/api/stock-movements/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ movements }),
        }).catch(() => {});
      }
    }

    // If paid, create cash flow entry
    if (paymentMethod !== 'Pendente') {
      const currentFlow = getCashFlow();
      const newCashEntry = {
        id: generateId(),
        date: new Date().toISOString(),
        type: 'in' as const,
        amount: activeTotal,
        description: `Consumo Interno (${paymentMethod}): ${reason}`,
        registerId: currentRegister?.id || 'retroactive'
      };
      saveCashFlow([newCashEntry, ...currentFlow]);
    }

    setIsCompleted(true);
    setTimeout(() => {
      setIsCompleted(false);
      setCart([]);
      setReason('');
      setPaymentMethod('Pendente');
      setEditingConsumption(null);
    }, 3000);
  };

  const handleEdit = (consumption: InternalConsumption) => {
    setEditingConsumption(consumption);
    setCart(consumption.items);
    setReason(consumption.reason);
    setPaymentMethod(consumption.paymentMethod || 'Pendente');
    // Check if the price used was sellPrice or buyPrice
    // Simple heuristic: if any item price matches the product's sellPrice and not buyPrice, it's 'sale'
    const firstItem = consumption.items[0];
    const product = products.find(p => p.id === firstItem?.productId);
    if (product && firstItem?.price === product.promoPrice && product.promoActive && product.promoPrice && product.promoPrice > 0) {
      setPriceType('promo');
    } else if (product && firstItem?.price === product.sellPrice && product.sellPrice !== product.buyPrice) {
      setPriceType('sale');
    } else {
      setPriceType('cost');
    }
    setView('register');
  };

  const handleDelete = (consumption: InternalConsumption) => {
    if (!window.confirm('Tem certeza que deseja excluir este registro de consumo? O estoque será restaurado.')) {
      return;
    }

    setPendingDeleteConsumption(consumption);
  };

  const executeDeleteConsumption = (consumption: InternalConsumption) => {
    // Revert stock
    const updatedProducts = products.map(p => {
      const item = consumption.items.find(i => i.productId === p.id);
      if (item) {
        return { ...p, stock: p.stock + item.quantity };
      }
      return p;
    });

    saveProducts(updatedProducts);
    setProducts(updatedProducts);

    // Remove consumption
    const updatedConsumptions = consumptions.filter(c => c.id !== consumption.id);
    saveInternalConsumptions(updatedConsumptions);
    setConsumptions(updatedConsumptions);
  };

  const cancelEdit = () => {
    setEditingConsumption(null);
    setCart([]);
    setReason('');
    setPaymentMethod('Pendente');
    setPriceType('cost');
  };

  const handleSendToPDV = (consumption: InternalConsumption) => {
    if (!window.confirm('Deseja enviar este consumo para o PDV? (O registro de consumo será convertido em uma venda e o estoque restaurado para ser vendido no caixa)')) {
      return;
    }

    // Revert stock
    const updatedProducts = products.map(p => {
      const item = consumption.items.find(i => i.productId === p.id);
      if (item) {
        return { ...p, stock: p.stock + item.quantity };
      }
      return p;
    });

    saveProducts(updatedProducts);
    setProducts(updatedProducts);

    // Remove consumption
    const updatedConsumptions = consumptions.filter(c => c.id !== consumption.id);
    saveInternalConsumptions(updatedConsumptions);
    setConsumptions(updatedConsumptions);

    // Navigate to PDV
    navigate('/pdv', { state: { importCart: consumption.items } });
  };

  if (view === 'history') {
    return (
      <div className="animate-in fade-in duration-500 h-full flex flex-col max-w-6xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-4">
            <Button variant="ghost" onClick={() => setView('register')} className="text-gray-600 hover:bg-gray-100">
              <ArrowLeft className="w-5 h-5 mr-2" />
              Voltar
            </Button>
            <h2 className="text-2xl font-bold text-gray-800">Histórico de Consumo</h2>
          </div>
        </div>

        <Card className="border-0 shadow-sm rounded-2xl bg-white overflow-hidden flex-1">
          <CardContent className="p-0 h-full overflow-auto overflow-x-auto">
            {consumptions.length === 0 ? (
              <div className="p-8 text-center text-gray-500 flex flex-col items-center justify-center h-full">
                <History className="w-12 h-12 text-gray-300 mb-4" />
                <p>Nenhum registro de consumo interno encontrado.</p>
              </div>
            ) : (
              <table className="w-full text-sm text-left">
                <thead className="text-xs text-gray-500 uppercase bg-gray-50/50 border-b border-gray-100 sticky top-0 z-10">
                  <tr>
                    <th className="px-6 py-4 font-semibold">Data</th>
                    <th className="px-6 py-4 font-semibold">Motivo</th>
                    <th className="px-6 py-4 font-semibold">Pagamento</th>
                    <th className="px-6 py-4 font-semibold">Itens</th>
                    <th className="px-6 py-4 font-semibold text-right">Valor</th>
                    <th className="px-6 py-4 font-semibold text-center">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {consumptions.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()).map((consumption) => (
                    <tr key={consumption.id} className="hover:bg-gray-50/50 transition-colors">
                      <td className="px-6 py-4 whitespace-nowrap text-gray-600">
                        {new Date(consumption.date).toLocaleDateString('pt-BR')} <span className="text-gray-400 text-xs ml-1">{new Date(consumption.date).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
                      </td>
                      <td className="px-6 py-4 font-medium text-gray-800">
                        {consumption.reason}
                      </td>
                      <td className="px-6 py-4">
                        <span className={`text-[10px] font-black px-2 py-1 rounded-md uppercase tracking-wider ${
                          !consumption.paymentMethod || consumption.paymentMethod === 'Pendente' as any
                            ? 'bg-gray-100 text-gray-500' 
                            : 'bg-green-100 text-green-600'
                        }`}>
                          {!consumption.paymentMethod ? 'Pendente' : consumption.paymentMethod}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-gray-600">
                        <div className="flex flex-col gap-1">
                          {consumption.items.map((item, idx) => (
                            <span key={idx} className="text-xs">
                              {item.quantity}x {item.name}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-6 py-4 text-right font-bold text-mr-red">
                        {formatCurrency(consumption.totalCost)}
                      </td>
                      <td className="px-6 py-4 text-center">
                        <div className="flex items-center justify-center gap-2">
                          {(!consumption.paymentMethod || consumption.paymentMethod === 'Pendente' as any) && (
                            <button 
                              onClick={() => handleSendToPDV(consumption)}
                              className="flex items-center gap-1.5 px-3 py-1.5 bg-green-600 hover:bg-green-700 text-white rounded-lg transition-colors font-bold text-xs"
                              title="Pagar no PDV"
                            >
                              <DollarSign size={14} /> Pagar
                            </button>
                          )}
                          <button 
                            onClick={() => handleEdit(consumption)}
                            className="p-2 text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                            title="Editar"
                          >
                            <Edit size={18} />
                          </button>
                          <button 
                            onClick={() => handleDelete(consumption)}
                            className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                            title="Excluir"
                          >
                            <Trash2 size={18} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col md:flex-row gap-6 animate-in fade-in duration-500">
      {/* Products Section */}
      <div className="flex-1 flex flex-col h-full overflow-hidden">
        <div className="mb-6 space-y-4 shrink-0">
          <div className="flex flex-col sm:flex-row gap-4">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={20} />
              <Input 
                placeholder="Buscar produtos por nome ou código..." 
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-10 h-12 rounded-xl bg-white border-gray-200 focus:ring-mr-red focus:border-mr-red shadow-sm"
              />
            </div>
            
            <div className="flex bg-white rounded-xl border border-gray-200 p-1 shadow-sm">
              <button 
                onClick={() => setDisplayMode('grid')}
                className={`p-2 rounded-lg transition-all ${displayMode === 'grid' ? 'bg-mr-red text-white shadow-sm' : 'text-gray-400 hover:text-gray-600'}`}
              >
                <div className="grid grid-cols-2 gap-0.5">
                  <div className="w-1.5 h-1.5 bg-current rounded-[1px]"></div>
                  <div className="w-1.5 h-1.5 bg-current rounded-[1px]"></div>
                  <div className="w-1.5 h-1.5 bg-current rounded-[1px]"></div>
                  <div className="w-1.5 h-1.5 bg-current rounded-[1px]"></div>
                </div>
              </button>
              <button 
                onClick={() => setDisplayMode('list')}
                className={`p-2 rounded-lg transition-all ${displayMode === 'list' ? 'bg-mr-red text-white shadow-sm' : 'text-gray-400 hover:text-gray-600'}`}
              >
                <div className="flex flex-col gap-1">
                  <div className="w-4 h-1 bg-current rounded-[1px]"></div>
                  <div className="w-4 h-1 bg-current rounded-[1px]"></div>
                  <div className="w-4 h-1 bg-current rounded-[1px]"></div>
                </div>
              </button>
            </div>

            <Button 
              onClick={() => setView('history')}
              variant="outline"
              className="h-12 rounded-xl border-gray-200 text-gray-600 hover:bg-gray-50 hover:text-gray-900"
            >
              <History className="w-5 h-5 mr-2" />
              Histórico
            </Button>

            {/* Mobile Cart Toggle */}
            <Button 
              onClick={() => setIsMobileCartOpen(true)}
              className="md:hidden h-12 relative bg-mr-red hover:bg-mr-red-dark text-white rounded-xl shadow-md"
            >
              <Coffee className="w-5 h-5 mr-2" />
              Ver Itens
              {totalItems > 0 && (
                <span className="absolute -top-2 -right-2 bg-mr-yellow text-mr-red w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shadow-sm">
                  {totalItems}
                </span>
              )}
            </Button>
          </div>

          <div className="flex gap-2 overflow-x-auto pb-2 scrollbar-hide">
            {categories.map(category => (
              <button
                key={category}
                onClick={() => setSelectedCategory(category)}
                className={`px-5 py-2.5 rounded-xl text-sm font-medium whitespace-nowrap transition-all duration-200 ${
                  selectedCategory === category 
                    ? 'bg-mr-red text-white shadow-md' 
                    : 'bg-white text-gray-600 hover:bg-gray-50 border border-gray-200'
                }`}
              >
                {category}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto pr-2 pb-20 md:pb-0">
          {displayMode === 'grid' ? (
            <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {filteredProducts.map(product => (
                <Card 
                  key={product.id} 
                  className={`cursor-pointer transition-all duration-200 hover:shadow-lg border-gray-200 overflow-hidden group ${product.stock <= 0 ? 'opacity-50 grayscale' : 'hover:border-mr-red/30'}`}
                  onClick={() => addToCart(product)}
                >
                  <div className="aspect-square bg-gray-50 relative overflow-hidden">
                    {product.imageUrl ? (
                      <img src={product.imageUrl} alt={product.name} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-gray-300">
                        <Package size={48} />
                      </div>
                    )}
                    {product.stock <= 0 && (
                      <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
                        <span className="text-white font-bold bg-red-500 px-3 py-1 rounded-full text-sm">Esgotado</span>
                      </div>
                    )}
                  </div>
                  <CardContent className="p-4">
                    <div className="text-xs text-gray-500 mb-1">{product.category}</div>
                    <h3 className="font-semibold text-gray-800 line-clamp-2 min-h-[2.5rem] leading-tight mb-2">{product.name}</h3>
                    <div className="flex justify-between items-end">
                      <div>
                        <div className="text-[10px] text-gray-400 font-bold uppercase tracking-wider leading-none mb-1">Custo</div>
                        <div className="font-bold text-mr-red text-sm">{formatCurrency(product.buyPrice)}</div>
                      </div>
                      <div className="text-right">
                        <div className="text-[10px] text-gray-400 font-bold uppercase tracking-wider leading-none mb-1">Venda</div>
                        <div className="font-bold text-gray-900 text-sm">{formatCurrency(product.sellPrice)}</div>
                      </div>
                    </div>
                    <div className="mt-3 pt-3 border-t border-gray-50 flex justify-between items-center">
                      <span className="text-[10px] text-gray-400 uppercase font-black">Estoque</span>
                      <span className={`text-xs font-bold ${product.stock > 5 ? 'text-gray-600' : 'text-mr-red font-black'}`}>{product.stock} un</span>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : (
            <Card className="border-0 shadow-sm rounded-2xl bg-white overflow-hidden">
              <CardContent className="p-0 overflow-x-auto">
                <table className="w-full text-sm text-left min-w-[500px]">
                  <thead className="text-[10px] text-gray-400 uppercase font-black bg-gray-50 border-b border-gray-100">
                    <tr>
                      <th className="px-6 py-4">Produto</th>
                      <th className="px-6 py-4 text-center">Estoque</th>
                      <th className="px-6 py-4 text-right">Preço Custo</th>
                      <th className="px-6 py-4 text-right">Preço Venda</th>
                      <th className="px-6 py-4 text-center">Ação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-50">
                    {filteredProducts.map(product => (
                      <tr 
                        key={product.id} 
                        className={`hover:bg-gray-50/50 transition-colors group ${product.stock <= 0 ? 'opacity-50' : ''}`}
                      >
                        <td className="px-6 py-4">
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-lg bg-gray-50 border border-gray-100 overflow-hidden flex-shrink-0">
                              {product.imageUrl ? (
                                <img src={product.imageUrl} alt={product.name} className="w-full h-full object-cover" />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center text-gray-300">
                                  <Package size={20} />
                                </div>
                              )}
                            </div>
                            <div className="min-w-0">
                               <p className="font-bold text-gray-800 truncate">{product.name}</p>
                               <p className="text-[10px] text-gray-400 font-bold uppercase">{product.category}</p>
                            </div>
                          </div>
                        </td>
                        <td className="px-6 py-4 text-center">
                          <span className={`text-xs font-black px-2 py-1 rounded-md ${product.stock > 5 ? 'bg-gray-100 text-gray-600' : 'bg-red-50 text-mr-red'}`}>
                            {product.stock} un
                          </span>
                        </td>
                        <td className="px-6 py-4 text-right font-bold text-mr-red">
                          {formatCurrency(product.buyPrice)}
                        </td>
                        <td className="px-6 py-4 text-right font-bold text-gray-900">
                          {formatCurrency(product.sellPrice)}
                        </td>
                        <td className="px-6 py-4 text-center">
                          <Button 
                            size="sm" 
                            disabled={product.stock <= 0}
                            className="rounded-xl bg-gray-900 hover:bg-black text-white px-4"
                            onClick={() => addToCart(product)}
                          >
                            Adicionar
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      {/* Cart Section - Desktop & Mobile Overlay */}
      <AnimatePresence>
        {(isMobileCartOpen || window.innerWidth >= 768) && (
          <motion.div 
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 20 }}
            className={`
              fixed inset-0 z-50 md:relative md:z-auto md:inset-auto
              ${isMobileCartOpen ? 'bg-black/50' : ''}
              md:bg-transparent md:w-96 shrink-0 flex flex-col
            `}
            onClick={(e) => {
              if (e.target === e.currentTarget && isMobileCartOpen) setIsMobileCartOpen(false);
            }}
          >
            <Card className={`
              flex-1 flex flex-col h-full border-0 md:border md:border-gray-200 rounded-none md:rounded-2xl shadow-2xl md:shadow-lg overflow-hidden
              ${isMobileCartOpen ? 'w-[85%] ml-auto' : ''}
            `}>
              <CardHeader className="bg-mr-red text-white p-4 shrink-0 flex flex-row items-center justify-between">
                <div className="flex items-center gap-2">
                  <Coffee className="w-5 h-5 text-mr-yellow" />
                  <CardTitle className="text-lg">Consumo Interno</CardTitle>
                </div>
                {isMobileCartOpen && (
                  <button onClick={() => setIsMobileCartOpen(false)} className="p-1 hover:bg-white/20 rounded-full transition-colors">
                    <X size={20} />
                  </button>
                )}
              </CardHeader>
              
              <CardContent className="flex-1 overflow-y-auto p-4 bg-gray-50/50">
                {cart.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-gray-400 space-y-4">
                    <Coffee size={48} className="opacity-20" />
                    <p>Nenhum item adicionado</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <AnimatePresence>
                      {cart.map(item => (
                        <motion.div 
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          exit={{ opacity: 0, height: 0 }}
                          key={item.productId} 
                          className="bg-white p-3 rounded-xl shadow-sm border border-gray-100 flex items-center justify-between gap-3"
                        >
                          <div className="flex-1 min-w-0">
                            <h4 className="font-semibold text-gray-800 text-sm truncate">{item.name}</h4>
                            <div className="text-mr-red font-bold text-sm">{formatCurrency(item.price)}</div>
                          </div>
                          
                          <div className="flex items-center gap-2 bg-gray-50 rounded-lg p-1 border border-gray-200 shrink-0">
                            <button 
                              onClick={() => updateQuantity(item.productId, -1)}
                              className="w-8 h-8 flex items-center justify-center text-gray-600 hover:bg-white hover:text-mr-red rounded-md transition-colors"
                            >
                              <Minus size={16} />
                            </button>
                            <span className="w-6 text-center font-semibold text-sm">{item.quantity}</span>
                            <button 
                              onClick={() => updateQuantity(item.productId, 1)}
                              className="w-8 h-8 flex items-center justify-center text-gray-600 hover:bg-white hover:text-green-600 rounded-md transition-colors"
                            >
                              <Plus size={16} />
                            </button>
                          </div>
                          
                          <button 
                            onClick={() => removeFromCart(item.productId)}
                            className="p-2 text-gray-400 hover:text-mr-red hover:bg-red-50 rounded-lg transition-colors shrink-0"
                          >
                            <Trash2 size={18} />
                          </button>
                        </motion.div>
                      ))}
                    </AnimatePresence>
                  </div>
                )}
              </CardContent>

              <CardFooter className="p-4 bg-white border-t border-gray-100 flex-col gap-4 shrink-0">
                <div className="w-full flex justify-between items-center mb-2">
                  <span className="text-gray-500 font-medium">Custo Total ({totalItems} itens)</span>
                  <span className="text-2xl font-bold text-mr-red">{formatCurrency(totalCost)}</span>
                </div>

                <div className="w-full space-y-3">
                  <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest leading-none">Meio de Pagamento</label>
                  <div className="grid grid-cols-4 gap-2">
                    {[
                      { id: 'Pendente', icon: ShieldCheck, label: 'Pendente', activeClass: 'bg-gray-500 border-gray-500 text-white shadow-md scale-[1.02]' },
                      { id: 'Dinheiro', icon: Banknote, label: 'Dinheiro', activeClass: 'bg-green-500 border-green-500 text-white shadow-md scale-[1.02]' },
                      { id: 'Pix', icon: Wallet, label: 'Pix', activeClass: 'bg-blue-500 border-blue-500 text-white shadow-md scale-[1.02]' },
                      { id: 'Cartão', icon: CreditCard, label: 'Cartão', activeClass: 'bg-purple-500 border-purple-500 text-white shadow-md scale-[1.02]' }
                    ].map((method) => {
                      const Icon = method.icon;
                      const isActive = paymentMethod === method.id;
                      return (
                        <button
                          key={method.id}
                          onClick={() => setPaymentMethod(method.id as any)}
                          className={`flex flex-col items-center justify-center py-2 px-1 rounded-xl border-2 transition-all gap-1 ${
                            isActive 
                              ? method.activeClass
                              : 'bg-white border-gray-100 text-gray-400 hover:border-gray-200'
                          }`}
                        >
                          <Icon className={`w-5 h-5 ${isActive ? 'text-white' : 'text-gray-400'}`} />
                          <span className="text-[10px] font-black truncate">{method.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="w-full space-y-1.5">
                  <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest leading-none">Qual Preço Usar?</label>
                  <div className="flex bg-gray-100 p-1 rounded-xl gap-1">
                    <button
                      onClick={() => {
                        setPriceType('cost');
                        setCart(cart.map(item => {
                          const p = products.find(prod => prod.id === item.productId);
                          return { ...item, price: p?.buyPrice ?? item.price };
                        }));
                      }}
                      className={`flex-1 py-2 text-xs font-black rounded-lg transition-all ${priceType === 'cost' ? 'bg-white text-mr-red shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
                    >
                      Custo
                    </button>
                    <button
                      onClick={() => {
                        setPriceType('sale');
                        setCart(cart.map(item => {
                          const p = products.find(prod => prod.id === item.productId);
                          return { ...item, price: p?.sellPrice ?? item.price };
                        }));
                      }}
                      className={`flex-1 py-2 text-xs font-black rounded-lg transition-all ${priceType === 'sale' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
                    >
                      Venda
                    </button>
                    <button
                      onClick={() => {
                        setPriceType('promo');
                        setCart(cart.map(item => {
                          const p = products.find(prod => prod.id === item.productId);
                          const promoPrice = p?.promoActive && p.promoPrice && p.promoPrice > 0 ? p.promoPrice : p?.sellPrice ?? item.price;
                          return { ...item, price: promoPrice };
                        }));
                      }}
                      className={`flex-1 py-2 text-xs font-black rounded-lg transition-all ${priceType === 'promo' ? 'bg-white text-green-600 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
                    >
                      Promoção
                    </button>
                  </div>
                </div>

                <div className="w-full space-y-1.5">
                  <label className="text-[10px] font-black text-gray-400 uppercase tracking-widest leading-none">Motivo / Observação</label>
                  <Input 
                    placeholder="Ex: Consumo funcionários, Quebra..." 
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    className="h-10 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red focus:border-mr-red text-sm font-medium"
                  />
                </div>

                <div className="w-full flex gap-2">
                  {editingConsumption && (
                    <Button 
                      variant="outline"
                      className="flex-1 h-14 text-lg font-bold rounded-xl border-gray-200 text-gray-600 hover:bg-gray-50"
                      onClick={cancelEdit}
                    >
                      Cancelar
                    </Button>
                  )}
                  <Button 
                    className={`flex-[2] h-14 text-lg font-bold rounded-xl text-white shadow-lg transition-all active:scale-[0.98] ${
                      editingConsumption 
                        ? 'bg-blue-600 hover:bg-blue-700 shadow-blue-600/20' 
                        : 'bg-green-600 hover:bg-green-700 shadow-green-600/20'
                    }`}
                    disabled={cart.length === 0 || !reason.trim()}
                    onClick={handleRegister}
                  >
                    {editingConsumption ? 'Salvar Edição' : 'Registrar Consumo'}
                  </Button>
                </div>
              </CardFooter>
            </Card>
          </motion.div>
        )}
      </AnimatePresence>

      <AdminAuthModal
        isOpen={pendingDeleteConsumption !== null}
        onClose={() => setPendingDeleteConsumption(null)}
        onSuccess={() => {
          if (!pendingDeleteConsumption) return;
          executeDeleteConsumption(pendingDeleteConsumption);
          setPendingDeleteConsumption(null);
        }}
        title="Excluir Consumo"
        message="Para excluir um registro de consumo interno, informe a senha gerencial ou a senha de um administrador/gerente."
        actionLabel="Excluir Consumo Interno"
        actionDetails={pendingDeleteConsumption ? `Exclusao do consumo de ${new Date(pendingDeleteConsumption.date).toLocaleString('pt-BR')}` : ''}
        actionLocation="Consumo Interno"
      />

      {/* Success Modal */}
      <AnimatePresence>
        {isCompleted && (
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
              className="bg-white rounded-3xl p-8 max-w-sm w-full text-center shadow-2xl relative"
            >
              <button 
                onClick={() => setIsCompleted(false)}
                className="absolute top-4 right-4 text-gray-400 hover:text-gray-600 transition-colors"
              >
                <X className="w-6 h-6" />
              </button>
              <div className="w-24 h-24 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-6">
                <CheckCircle2 className="w-12 h-12 text-green-600" />
              </div>
              <h2 className="text-2xl font-bold text-gray-800 mb-2">Consumo Registrado!</h2>
              <p className="text-gray-500 mb-6">O estoque foi atualizado com sucesso.</p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
