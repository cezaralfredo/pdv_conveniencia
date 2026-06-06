import React, { useState, useEffect, useMemo, useDeferredValue } from 'react';
import { getCustomers, saveCustomers, deleteCustomer, Customer, getSales, Sale, loadHistoricalData } from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AdminAuthModal } from '@/components/AdminAuthModal';
import { Plus, Search, Edit, Trash2, Users, Phone, MessageCircle, MapPin, User as UserIcon, History, ShoppingBag, X, Calendar } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { formatCurrency } from '@/lib/utils';

export default function Customers() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [search, setSearch] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const [customerToDelete, setCustomerToDelete] = useState<string | null>(null);
  const [pendingAuthCustomerId, setPendingAuthCustomerId] = useState<string | null>(null);
  const [currentCustomer, setCurrentCustomer] = useState<Partial<Customer>>({});
  const [viewingHistory, setViewingHistory] = useState<Customer | null>(null);

  useEffect(() => {
    void loadHistoricalData(['sales']);
    setCustomers(getCustomers());
    setSales(getSales());
  }, []);

  const syncEvents = useMemo(() => ['customersUpdated', 'salesUpdated'], []);
  useDataSync(syncEvents, () => {
    setCustomers(getCustomers());
    setSales(getSales());
  });

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    let newCustomers;
    if (currentCustomer.id) {
      newCustomers = customers.map(c => c.id === currentCustomer.id ? { ...c, ...currentCustomer } as Customer : c);
    } else {
      newCustomers = [...customers, { ...currentCustomer, id: Date.now().toString(), purchases: 0, history: [] } as Customer];
    }
    setCustomers(newCustomers);
    saveCustomers(newCustomers);
    setIsEditing(false);
    setCurrentCustomer({});
  };

  const handleDelete = (id: string) => {
    const confirmed = window.confirm('Tem certeza que deseja excluir este cliente?');
    if (confirmed) {
      setCustomerToDelete(id);
    }
  };

  const confirmDelete = () => {
    if (customerToDelete) {
      setPendingAuthCustomerId(customerToDelete);
      setCustomerToDelete(null);
    }
  };

  const deferredSearch = useDeferredValue(search);
  const filteredCustomers = useMemo(() =>
    customers.filter(c =>
      (c.name || '').toLowerCase().includes(deferredSearch.toLowerCase()) ||
      (c.phone || '').includes(deferredSearch)
    ),
  [customers, deferredSearch]);

  const salesByCustomer = useMemo(() => {
    const m = new Map<string, Sale[]>();
    for (const s of sales) {
      if (!s.customerId || (s as any).status === 'cancelled') continue;
      const arr = m.get(s.customerId);
      if (arr) arr.push(s); else m.set(s.customerId, [s]);
    }
    return m;
  }, [sales]);

  const openWhatsApp = (phone: string) => {
    const cleanPhone = phone.replace(/\D/g, '');
    window.open(`https://wa.me/55${cleanPhone}`, '_blank');
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h2 className="text-3xl font-bold text-gray-900">Clientes</h2>
          <p className="text-gray-500 text-sm mt-1">Gerencie sua base de clientes e contatos.</p>
        </div>
        <Button 
          onClick={() => { setIsEditing(true); setCurrentCustomer({}); }} 
          className="bg-mr-yellow hover:bg-mr-yellow-dark text-mr-red-dark font-bold rounded-xl shadow-sm w-full sm:w-auto h-12 px-6"
        >
          <Plus className="mr-2 h-5 w-5" /> Novo Cliente
        </Button>
      </div>

      <AnimatePresence mode="wait">
        {isEditing ? (
          <motion.div
            key="edit"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
          >
            <Card className="border-0 shadow-lg rounded-2xl overflow-hidden">
              <CardHeader className="bg-gray-50 border-b border-gray-100">
                <CardTitle className="text-xl text-gray-800 flex items-center gap-2">
                  <Users className="w-5 h-5 text-mr-red" />
                  {currentCustomer.id ? 'Editar Cliente' : 'Cadastrar Novo Cliente'}
                </CardTitle>
              </CardHeader>
              <CardContent className="p-6">
                <form onSubmit={handleSave} className="space-y-6">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="space-y-2">
                      <label className="text-sm font-semibold text-gray-700">Nome Completo *</label>
                      <Input required className="h-12 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red focus:border-mr-red transition-colors" value={currentCustomer.name || ''} onChange={e => setCurrentCustomer({...currentCustomer, name: e.target.value})} placeholder="Ex: João da Silva" />
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-semibold text-gray-700">Telefone / WhatsApp *</label>
                      <Input required className="h-12 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red focus:border-mr-red transition-colors" value={currentCustomer.phone || ''} onChange={e => setCurrentCustomer({...currentCustomer, phone: e.target.value})} placeholder="(00) 00000-0000" />
                    </div>
                    <div className="space-y-2 md:col-span-2">
                      <label className="text-sm font-semibold text-gray-700">Endereço</label>
                      <Input className="h-12 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red focus:border-mr-red transition-colors" value={currentCustomer.address || ''} onChange={e => setCurrentCustomer({...currentCustomer, address: e.target.value})} placeholder="Rua, Número, Bairro" />
                    </div>
                    <div className="space-y-2 md:col-span-2">
                      <label className="text-sm font-semibold text-gray-700">URL da Foto (Avatar)</label>
                      <div className="flex gap-3">
                        <Input className="h-12 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red focus:border-mr-red transition-colors flex-1" value={currentCustomer.avatarUrl || ''} onChange={e => setCurrentCustomer({...currentCustomer, avatarUrl: e.target.value})} placeholder="https://exemplo.com/avatar.jpg" />
                        {currentCustomer.avatarUrl && (
                          <div className="w-12 h-12 rounded-full border border-gray-200 overflow-hidden shrink-0 bg-gray-50">
                            <img src={currentCustomer.avatarUrl} alt="Preview" className="w-full h-full object-cover" onError={(e) => (e.currentTarget.src = '')} />
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <label className="text-sm font-semibold text-gray-700">Saldo de Crédito (R$)</label>
                    <div className="flex gap-3 items-start">
                      <div className="flex-1">
                        <Input
                          type="text"
                          inputMode="numeric"
                          className="h-12 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red focus:border-mr-red transition-colors"
                          value={currentCustomer.credit != null ? String(currentCustomer.credit).replace('.', ',') : '0'}
                          onChange={e => {
                            const raw = e.target.value.replace(',', '.');
                            const n = parseFloat(raw);
                            setCurrentCustomer({ ...currentCustomer, credit: isNaN(n) ? 0 : Math.max(0, n) });
                          }}
                          placeholder="0,00"
                        />
                        <p className="text-[10px] text-gray-400 mt-1">Crédito acumulado — será aplicado automaticamente no PDV</p>
                      </div>
                      {(currentCustomer.credit || 0) > 0 && (
                        <button
                          type="button"
                          onClick={() => setCurrentCustomer({ ...currentCustomer, credit: 0 })}
                          className="mt-3 text-xs text-red-500 hover:text-red-700 underline whitespace-nowrap"
                        >Zerar</button>
                      )}
                    </div>
                  </div>
                  <div className="flex justify-end gap-3 pt-6 border-t border-gray-100">
                    <Button type="button" variant="outline" className="h-12 px-6 rounded-xl border-gray-200 text-gray-600 hover:bg-gray-50" onClick={() => setIsEditing(false)}>Cancelar</Button>
                    <Button type="submit" className="h-12 px-8 rounded-xl bg-mr-red hover:bg-mr-red-dark text-white shadow-md shadow-gray-900/20">Salvar Cliente</Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          </motion.div>
        ) : (
          <motion.div
            key="list"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="space-y-6"
          >
            <div className="relative max-w-md">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-gray-400" />
              <Input 
                placeholder="Buscar por nome ou telefone..." 
                className="pl-12 h-12 rounded-xl border-gray-200 bg-white shadow-sm focus-visible:ring-mr-red"
                value={search || ''}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredCustomers.map(customer => {
                const customerSales = salesByCustomer.get(customer.id) ?? [];
                const totalSpent = customerSales.reduce((sum, s) => sum + s.total, 0);
                
                return (
                  <Card 
                    key={customer.id} 
                    className="border-0 shadow-sm hover:shadow-md transition-shadow rounded-2xl overflow-hidden bg-white group cursor-pointer"
                    onClick={() => { setCurrentCustomer(customer); setIsEditing(true); }}
                  >
                    <CardContent className="p-6">
                      <div className="flex items-start justify-between">
                        <div className="flex items-center gap-4">
                          <div className="w-14 h-14 rounded-full bg-gray-100 border-2 border-white shadow-sm overflow-hidden shrink-0 flex items-center justify-center">
                            {customer.avatarUrl ? (
                              <img src={customer.avatarUrl} alt={customer.name} className="w-full h-full object-cover" />
                            ) : (
                              <UserIcon className="w-6 h-6 text-gray-400" />
                            )}
                          </div>
                          <div>
                            <h3 className="font-bold text-gray-900 text-lg leading-tight">{customer.name}</h3>
                            <p className="text-sm text-gray-500 mt-1 flex items-center gap-1">
                              <Phone className="w-3 h-3" /> {customer.phone}
                            </p>
                          </div>
                        </div>
                        <div className="flex flex-col gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                          <Button variant="outline" size="icon" className="h-8 w-8 rounded-lg border-blue-200 text-blue-600 hover:bg-blue-50 hover:border-blue-300" onClick={(e) => { e.stopPropagation(); setCurrentCustomer(customer); setIsEditing(true); }}>
                            <Edit className="h-3 w-3" />
                          </Button>
                          <Button variant="outline" size="icon" className="h-8 w-8 rounded-lg border-red-200 text-red-600 hover:bg-red-50 hover:border-red-300" onClick={(e) => { e.stopPropagation(); handleDelete(customer.id); }}>
                            <Trash2 className="h-3 w-3" />
                          </Button>
                        </div>
                      </div>

                      {customer.address && (
                        <div className="mt-4 pt-4 border-t border-gray-50 flex items-start gap-2 text-sm text-gray-600">
                          <MapPin className="w-4 h-4 text-gray-400 shrink-0 mt-0.5" />
                          <span className="line-clamp-2">{customer.address}</span>
                        </div>
                      )}

                      <div className="mt-4 grid grid-cols-2 gap-3">
                        <div className="bg-blue-50 p-3 rounded-xl border border-blue-100">
                          <p className="text-[10px] uppercase font-bold text-blue-500 tracking-wider mb-1">Total Compras</p>
                          <p className="text-lg font-black text-blue-700 leading-none">{customerSales.length}</p>
                        </div>
                        <div className="bg-green-50 p-3 rounded-xl border border-green-100">
                          <p className="text-[10px] uppercase font-bold text-green-500 tracking-wider mb-1">Total Gasto</p>
                          <p className="text-lg font-black text-green-700 leading-none">{formatCurrency(totalSpent)}</p>
                        </div>
                      </div>
                      {(customer.credit || 0) > 0 && (
                        <div className="mt-3 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 flex items-center justify-between">
                          <span className="text-[11px] font-bold text-amber-700 uppercase tracking-wide">Crédito disponível</span>
                          <span className="text-sm font-black text-amber-700">{formatCurrency(customer.credit!)}</span>
                        </div>
                      )}

                      <div className="mt-4 flex items-center gap-2">
                        <Button 
                          variant="outline"
                          size="sm" 
                          className="flex-1 rounded-xl h-10 border-gray-200 text-gray-600 hover:bg-gray-50"
                          onClick={(e) => { e.stopPropagation(); setViewingHistory(customer); }}
                        >
                          <History className="w-4 h-4 mr-2" /> Histórico
                        </Button>
                        <Button 
                          size="sm" 
                          className="flex-1 bg-[#25D366] hover:bg-[#128C7E] text-white rounded-xl shadow-sm shadow-green-500/20 h-10"
                          onClick={(e) => { e.stopPropagation(); openWhatsApp(customer.phone); }}
                        >
                          <MessageCircle className="w-4 h-4 mr-2" /> WhatsApp
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
              {filteredCustomers.length === 0 && (
                <div className="col-span-full py-12 text-center text-gray-400 bg-white rounded-2xl border border-dashed border-gray-200">
                  <Users className="w-12 h-12 mx-auto mb-3 opacity-20" />
                  <p className="text-lg">Nenhum cliente encontrado.</p>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {viewingHistory && (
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
              className="bg-white rounded-3xl max-w-2xl w-full max-h-[80vh] flex flex-col shadow-2xl overflow-hidden"
            >
              <div className="p-6 border-b border-gray-100 flex items-center justify-between bg-gray-50">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-full bg-mr-red flex items-center justify-center text-white font-bold text-xl">
                    {(viewingHistory.name || 'C').charAt(0).toUpperCase()}
                  </div>
                  <div>
                    <h2 className="text-xl font-bold text-gray-900">{viewingHistory.name}</h2>
                    <p className="text-sm text-gray-500">Histórico de Compras</p>
                  </div>
                </div>
                <Button variant="ghost" size="icon" onClick={() => setViewingHistory(null)} className="rounded-full">
                  <X className="w-6 h-6" />
                </Button>
              </div>
              
              <div className="flex-1 overflow-y-auto p-6 space-y-4 custom-scrollbar">
                {(() => {
                  const historySales = sales
                    .filter(s => s.customerId === viewingHistory.id && (s as any).status !== 'cancelled')
                    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
                  return historySales.length > 0 ? (
                    historySales.map(sale => (
                      <div key={sale.id} className="bg-gray-50 rounded-2xl p-4 border border-gray-100">
                        <div className="flex justify-between items-start mb-3">
                          <div className="flex items-center gap-2 text-sm font-semibold text-gray-600">
                            <Calendar className="w-4 h-4" />
                            {new Date(sale.date).toLocaleDateString('pt-BR')} {new Date(sale.date).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                          </div>
                          <div className="bg-white px-3 py-1 rounded-lg border border-gray-200 text-xs font-bold text-mr-red">
                            {sale.paymentMethod}
                          </div>
                        </div>

                        <div className="space-y-2">
                          {sale.items.map((item, idx) => (
                            <div key={idx} className="flex justify-between text-sm">
                              <span className="text-gray-700">{item.quantity}x {item.name}</span>
                              <span className="font-medium text-gray-900">{formatCurrency(item.price * item.quantity)}</span>
                            </div>
                          ))}
                        </div>

                        <div className="mt-3 pt-3 border-t border-gray-200 flex justify-between items-center">
                          <span className="text-xs font-bold text-gray-500 uppercase">Total da Venda</span>
                          <span className="text-lg font-black text-mr-red">{formatCurrency(sale.total)}</span>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="py-12 text-center text-gray-400">
                      <ShoppingBag className="w-12 h-12 mx-auto mb-3 opacity-20" />
                      <p>Nenhuma compra registrada para este cliente.</p>
                    </div>
                  );
                })()}
              </div>

              <div className="p-6 border-t border-gray-100 bg-gray-50 flex justify-between items-center">
                <div className="text-sm text-gray-600">
                  Total de <span className="font-bold text-gray-900">{(salesByCustomer.get(viewingHistory.id) ?? []).length}</span> compras
                </div>
                <Button onClick={() => setViewingHistory(null)} className="bg-mr-red hover:bg-mr-red-dark text-white font-bold rounded-xl px-8">
                  Fechar
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {customerToDelete && (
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
              <h2 className="text-2xl font-bold text-gray-800 mb-2">Excluir Cliente?</h2>
              <p className="text-gray-500 mb-8">Esta ação não pode ser desfeita. O cliente será removido permanentemente da sua base de dados.</p>
              <div className="flex gap-3">
                <Button 
                  variant="outline" 
                  className="flex-1 h-12 rounded-xl font-semibold border-gray-200 text-gray-600 hover:bg-gray-50"
                  onClick={() => setCustomerToDelete(null)}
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
        isOpen={pendingAuthCustomerId !== null}
        onClose={() => setPendingAuthCustomerId(null)}
        onSuccess={async () => {
          if (!pendingAuthCustomerId) return;
          await deleteCustomer(pendingAuthCustomerId);
          setCustomers(getCustomers());
          setPendingAuthCustomerId(null);
        }}
        title="Excluir Cliente"
        message="Para excluir um cliente, informe a senha gerencial ou a senha de um administrador/gerente."
        actionLabel="Excluir Cliente"
        actionDetails="Exclusao de cliente do cadastro."
        actionLocation="Clientes"
      />
    </div>
  );
}
