import React, { useState, useEffect, useMemo, useDeferredValue } from 'react';
import { getCustomers, saveCustomers, saveCustomerFast, isWorkingOffline, deleteCustomer, Customer, getSales, Sale, loadHistoricalData } from '@/store/data';
import { toast } from 'sonner';
import { useDataSync } from '@/hooks/useDataSync';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AdminAuthModal } from '@/components/AdminAuthModal';
import { Plus, Search, Edit, Trash2, Users, Phone, MessageCircle, MapPin, User as UserIcon, History, ShoppingBag, X, Calendar } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { formatCurrency, formatCurrencyInput, formatPhone, parseCurrency, matchesSearch } from '@/lib/utils';

export default function Customers() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [search, setSearch] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const [customerToDelete, setCustomerToDelete] = useState<string | null>(null);
  const [pendingAuthCustomerId, setPendingAuthCustomerId] = useState<string | null>(null);
  const [currentCustomer, setCurrentCustomer] = useState<Partial<Customer>>({});
  const [creditInput, setCreditInput] = useState('');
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
    const customerData = { ...currentCustomer, credit: parseCurrency(creditInput) };
    let newCustomers;
    if (customerData.id) {
      newCustomers = customers.map(c => c.id === customerData.id ? { ...c, ...customerData } as Customer : c);
    } else {
      newCustomers = [...customers, { ...customerData, id: Date.now().toString(), purchases: 0, history: [] } as Customer];
    }
    setCustomers(newCustomers);
    if (isWorkingOffline()) {
      // Sem internet (app desktop): só este cliente vai para a fila. O crédito
      // não muda offline — só o servidor mexe no saldo.
      const saved = customerData.id ? newCustomers.find(c => c.id === customerData.id) : newCustomers[newCustomers.length - 1];
      if (saved) {
        void saveCustomerFast(saved).then(ok => {
          if (!ok) { toast.error('Sem internet e não foi possível guardar o cliente neste computador.'); return; }
          const prevCredit = customerData.id ? (customers.find(c => c.id === customerData.id)?.credit || 0) : 0;
          if ((customerData.credit || 0) !== prevCredit) {
            toast.warning('Sem internet: cliente salvo, mas o crédito só pode ser alterado com internet.', { duration: 6000 });
          } else {
            toast.warning('Sem internet: cliente salvo neste computador. Será enviado quando a conexão voltar.');
          }
        });
      }
    } else {
      saveCustomers(newCustomers);
    }
    setIsEditing(false);
    setCurrentCustomer({});
    setCreditInput('');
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
  const filteredCustomers = useMemo(() => {
    // Telefone comparado só pelos dígitos (o cadastro salva com máscara).
    const raw = deferredSearch.trim();
    const searchDigits = raw.replace(/\D/g, '');
    return customers
      .filter(c =>
        matchesSearch(c.name, raw) ||
        (searchDigits.length >= 3 && (c.phone || '').replace(/\D/g, '').includes(searchDigits))
      )
      .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'pt-BR', { sensitivity: 'base' }));
  }, [customers, deferredSearch]);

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
          <h2 className="text-[28px] sm:text-[34px] leading-none font-display font-extrabold text-zinc-900">Clientes</h2>
          <p className="text-sm font-semibold text-stone-600 mt-1.5">Gerencie sua base de clientes e contatos.</p>
        </div>
        <Button 
          onClick={() => { setIsEditing(true); setCurrentCustomer({}); setCreditInput(''); }}
          className="font-extrabold w-full sm:w-auto h-12 px-6"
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
                      <label className="text-xs font-extrabold text-zinc-700">Nome Completo *</label>
                      <Input required className="h-12" value={currentCustomer.name || ''} onChange={e => setCurrentCustomer({...currentCustomer, name: e.target.value})} placeholder="Ex: João da Silva" />
                    </div>
                    <div className="space-y-2">
                      <label className="text-xs font-extrabold text-zinc-700">Telefone / WhatsApp *</label>
                      <Input required inputMode="tel" className="h-12" value={currentCustomer.phone || ''} onChange={e => setCurrentCustomer({...currentCustomer, phone: formatPhone(e.target.value)})} placeholder="(00) 00000-0000" maxLength={15} />
                    </div>
                    <div className="space-y-2 md:col-span-2">
                      <label className="text-xs font-extrabold text-zinc-700">Endereço</label>
                      <Input className="h-12" value={currentCustomer.address || ''} onChange={e => setCurrentCustomer({...currentCustomer, address: e.target.value})} placeholder="Rua, Número, Bairro" />
                    </div>
                    <div className="space-y-2 md:col-span-2">
                      <label className="text-xs font-extrabold text-zinc-700">URL da Foto (Avatar)</label>
                      <div className="flex gap-3">
                        <Input className="h-12 flex-1" value={currentCustomer.avatarUrl || ''} onChange={e => setCurrentCustomer({...currentCustomer, avatarUrl: e.target.value})} placeholder="https://exemplo.com/avatar.jpg" />
                        {currentCustomer.avatarUrl && (
                          <div className="w-12 h-12 rounded-full border border-gray-200 overflow-hidden shrink-0 bg-gray-50">
                            <img src={currentCustomer.avatarUrl} alt="Preview" className="w-full h-full object-cover" onError={(e) => (e.currentTarget.src = '')} />
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-extrabold text-zinc-700">Saldo de Crédito (R$)</label>
                    <div className="flex gap-3 items-start">
                      <div className="flex-1">
                        <div className="relative">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-bold pointer-events-none">R$</span>
                          <Input
                            type="text"
                            inputMode="numeric"
                            className="h-12 pl-9"
                            value={creditInput}
                            onChange={e => setCreditInput(formatCurrencyInput(e.target.value))}
                            placeholder="0,00"
                          />
                        </div>
                        <p className="text-[10px] text-gray-400 mt-1">Crédito acumulado — será aplicado automaticamente no PDV</p>
                      </div>
                      {parseCurrency(creditInput) > 0 && (
                        <button
                          type="button"
                          onClick={() => setCreditInput('')}
                          className="mt-3 text-xs text-red-500 hover:text-red-700 underline whitespace-nowrap"
                        >Zerar</button>
                      )}
                    </div>
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-extrabold text-zinc-700">Tipo de Cliente</label>
                    <button
                      type="button"
                      onClick={() => setCurrentCustomer({ ...currentCustomer, isWholesale: !currentCustomer.isWholesale })}
                      className={`w-full h-12 px-4 rounded-xl border flex items-center justify-between transition-colors ${
                        currentCustomer.isWholesale
                          ? 'border-amber-400 bg-amber-50 text-amber-700'
                          : 'border-gray-200 bg-gray-50 text-gray-500 hover:border-gray-300'
                      }`}
                    >
                      <span className="text-sm font-semibold">Cliente Atacado</span>
                      <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${currentCustomer.isWholesale ? 'bg-amber-200 text-amber-800' : 'bg-gray-200 text-gray-500'}`}>
                        {currentCustomer.isWholesale ? 'Sim' : 'Não'}
                      </span>
                    </button>
                    <p className="text-[10px] text-gray-400">Itens adicionados no PDV pra esse cliente já entram no preço de Atacado.</p>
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
                className="pl-12 h-12"
                value={search || ''}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden">
              {/* cabeçalho da tabela */}
              <div className="hidden md:grid grid-cols-[2.2fr_1fr_1.1fr_1fr_auto] gap-3 px-4 py-2.5 bg-gray-50 border-b border-gray-100 text-[11px] uppercase font-bold text-gray-400 tracking-wider">
                <span>Cliente</span>
                <span>Compras</span>
                <span>Total Gasto</span>
                <span>Crédito</span>
                <span className="w-32" />
              </div>

              {filteredCustomers.length === 0 ? (
                <div className="py-16 text-center text-gray-400">
                  <Users className="w-12 h-12 mx-auto mb-3 opacity-20" />
                  <p className="text-lg">Nenhum cliente encontrado.</p>
                </div>
              ) : (
                filteredCustomers.map((customer, idx) => {
                  const customerSales = salesByCustomer.get(customer.id) ?? [];
                  const totalSpent = customerSales.reduce((sum, s) => sum + s.total, 0);

                  return (
                    <div
                      key={customer.id}
                      className={`group flex flex-col md:grid md:grid-cols-[2.2fr_1fr_1.1fr_1fr_auto] md:items-center gap-2.5 md:gap-3 px-4 py-2.5 sm:py-3 hover:bg-gray-50 transition-colors cursor-pointer${idx !== 0 ? ' border-t border-gray-100' : ''}`}
                      onClick={() => { setCurrentCustomer(customer); setCreditInput(customer.credit ? String(customer.credit).replace('.', ',') : ''); setIsEditing(true); }}
                    >
                      {/* nome + telefone + endereço */}
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-full bg-gray-100 overflow-hidden shrink-0 flex items-center justify-center text-gray-400 font-bold text-sm">
                          {customer.avatarUrl
                            ? <img src={customer.avatarUrl} alt={customer.name} className="w-full h-full object-cover" />
                            : (customer.name || 'C').charAt(0).toUpperCase()
                          }
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <p className="font-semibold text-gray-900 truncate leading-tight">{customer.name}</p>
                            {customer.isWholesale && (
                              <span className="shrink-0 px-1.5 py-0.5 rounded text-[9px] font-black bg-amber-100 text-amber-700">ATACADO</span>
                            )}
                          </div>
                          <p className="text-xs text-gray-400 flex items-center gap-1 mt-0.5">
                            <Phone className="w-3 h-3 shrink-0" />{customer.phone}
                          </p>
                          {customer.address && (
                            <p className="text-xs text-gray-400 flex items-center gap-1 mt-0.5 truncate">
                              <MapPin className="w-3 h-3 shrink-0" />{customer.address}
                            </p>
                          )}
                        </div>
                      </div>

                      {/* compras */}
                      <div className="flex items-center gap-2 md:block">
                        <span className="text-[11px] font-bold text-gray-400 uppercase md:hidden">Compras:</span>
                        <span className="text-blue-700 font-bold text-sm">{customerSales.length}</span>
                      </div>

                      {/* total gasto */}
                      <div className="flex items-center gap-2 md:block">
                        <span className="text-[11px] font-bold text-gray-400 uppercase md:hidden">Total:</span>
                        <span className="text-green-700 font-bold text-sm">{formatCurrency(totalSpent)}</span>
                      </div>

                      {/* crédito */}
                      <div className="flex items-center gap-2 md:block">
                        {(customer.credit || 0) > 0 ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-lg bg-amber-100 text-amber-700 text-xs font-bold">
                            {formatCurrency(customer.credit!)}
                          </span>
                        ) : (
                          <span className="text-xs text-gray-300">—</span>
                        )}
                      </div>

                      {/* ações */}
                      <div className="flex items-center gap-1.5 md:opacity-0 md:group-hover:opacity-100 transition-opacity" onClick={e => e.stopPropagation()}>
                        <Button variant="outline" size="icon" className="h-8 w-8 rounded-lg border-gray-200 text-gray-500 hover:bg-gray-100" title="Histórico" onClick={() => setViewingHistory(customer)}>
                          <History className="h-3.5 w-3.5" />
                        </Button>
                        <Button size="icon" className="h-8 w-8 rounded-lg bg-[#25D366] hover:bg-[#128C7E] text-white border-0 shadow-none" title="WhatsApp" onClick={() => openWhatsApp(customer.phone)}>
                          <MessageCircle className="h-3.5 w-3.5" />
                        </Button>
                        <Button variant="outline" size="icon" className="h-8 w-8 rounded-lg border-blue-200 text-blue-600 hover:bg-blue-50" title="Editar" onClick={() => { setCurrentCustomer(customer); setCreditInput(customer.credit ? String(customer.credit).replace('.', ',') : ''); setIsEditing(true); }}>
                          <Edit className="h-3.5 w-3.5" />
                        </Button>
                        <Button variant="outline" size="icon" className="h-8 w-8 rounded-lg border-red-200 text-red-500 hover:bg-red-50" title="Excluir" onClick={() => handleDelete(customer.id)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  );
                })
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
