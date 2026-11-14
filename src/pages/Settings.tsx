import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  getCompanySettings, saveCompanySettings, CompanySettings,
  getCategories, saveCategories, deleteCategory, Category, 
  getUnits, saveUnits, deleteUnit, Unit, 
  getUsers, saveUsers, saveUser, deleteUser, User,
  getRoles, saveRoles, deleteRole, Role, Permission,
  clearTransactionData, syncInitialData, assignInternalCodes, deleteAllProducts, getProducts,
  getIntegrationSettings, saveIntegrationSettings, IntegrationSettings,
  parseCardFeesConfig, DEFAULT_TON_CARD_FEES_CONFIG, CardBrandId
} from '@/store/data';
import { useDataSync } from '@/hooks/useDataSync';
import { getElectronAPI } from '@/lib/electronBridge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AdminAuthModal } from '@/components/AdminAuthModal';
import { 
  Save, Upload, Store, CheckCircle2, Tags, Ruler, Plus, Trash2,
  Edit, Database, AlertTriangle, X, Download, Loader2, Users, Shield, Lock, UserPlus, ShieldCheck,
  Eye, EyeOff, Zap, Globe, RefreshCcw, ExternalLink, CreditCard, Clock, Printer, Truck, MapPin, Navigation, Monitor
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { formatPhone, formatCpfCnpj, formatCurrencyInput, parseCurrency } from '@/lib/utils';
import { toast } from 'sonner';

type DayHours = { open: boolean; from: string; to: string };
type DeliveryTier = { maxKm: number; fee: number };
const DAYS_CFG = [
  { key: 'dom', label: 'Domingo' },
  { key: 'seg', label: 'Segunda' },
  { key: 'ter', label: 'Terça' },
  { key: 'qua', label: 'Quarta' },
  { key: 'qui', label: 'Quinta' },
  { key: 'sex', label: 'Sexta' },
  { key: 'sab', label: 'Sábado' },
];
const PAYMENT_OPTIONS = ['Dinheiro', 'Pix', 'Crédito', 'Crédito Parcelado', 'Débito', 'Pagar Depois'];

export default function Settings() {
  const [searchParams] = useSearchParams();
  const initialTab = (['empresa','categorias','unidades','usuarios','perfis','sistema','integracoes'] as const).find(t => t === searchParams.get('tab')) ?? 'empresa';
  const [activeTab, setActiveTab] = useState<'empresa' | 'categorias' | 'unidades' | 'usuarios' | 'perfis' | 'sistema' | 'integracoes'>(initialTab);
  const [showResetModal, setShowResetModal] = useState(false);
  const [showSyncModal, setShowSyncModal] = useState(false);
  const [resetSuccess, setResetSuccess] = useState(false);
  const [syncSuccess, setSyncSuccess] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isDeletingAllProducts, setIsDeletingAllProducts] = useState(false);
  const [pendingAuthAction, setPendingAuthAction] = useState<
    | { type: 'deleteCategory'; id: string }
    | { type: 'deleteUnit'; id: string }
    | { type: 'deleteUser'; id: string }
    | { type: 'deleteRole'; id: string }
    | { type: 'deleteAllProducts' }
    | { type: 'resetSystemData' }
    | null
  >(null);
  
  // Company Settings State
  const [settings, setSettings] = useState<CompanySettings>(getCompanySettings());
  const [isDirty, setIsDirty] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [managerPasswordSaved, setManagerPasswordSaved] = useState(false);
  const [isTogglingPdv2, setIsTogglingPdv2] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Categories State
  const [categories, setCategories] = useState<Category[]>([]);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategoryDesc, setNewCategoryDesc] = useState('');
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);

  // Units State
  const [units, setUnits] = useState<Unit[]>([]);
  const [newUnitName, setNewUnitName] = useState('');
  const [newUnitAbbr, setNewUnitAbbr] = useState('');
  const [editingUnitId, setEditingUnitId] = useState<string | null>(null);

  // Users State
  const [users, setUsers] = useState<User[]>([]);
  const [newUser, setNewUser] = useState<Partial<User>>({ active: true });
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [showUserPassword, setShowUserPassword] = useState(false);

  // Roles State
  const [roles, setRoles] = useState<Role[]>([]);
  const [newRole, setNewRole] = useState<Partial<Role>>({ permissions: [] });
  const [editingRoleId, setEditingRoleId] = useState<string | null>(null);
  const [integrations, setIntegrations] = useState<IntegrationSettings>({
    ifood: { active: false, clientId: '', clientSecret: '', merchantId: '' },
    ze: { active: false, clientId: '', clientSecret: '' },
    autoPolling: false
  });

  // Taxas iFood (editadas como texto, salvas no blur)
  const [ifoodFeeInputs, setIfoodFeeInputs] = useState({ fee: '', delivery: '', payment: '' });
  const [selectedCardBrandTab, setSelectedCardBrandTab] = useState<CardBrandId>('visa_master');
  const [showAllInstallmentsCfg, setShowAllInstallmentsCfg] = useState(false);

  const cardFeesCfg = useMemo(() => parseCardFeesConfig(settings), [settings]);

  const updateTonBrandRate = (brand: CardBrandId, field: 'debito' | 'creditoVista' | string, value: number) => {
    setIsDirty(true);
    setSettings(prev => {
      const currentCfg = parseCardFeesConfig(prev);
      const targetBrand = { ...currentCfg.brands[brand], parcelado: { ...currentCfg.brands[brand].parcelado } };
      if (field === 'debito') targetBrand.debito = value;
      else if (field === 'creditoVista') targetBrand.creditoVista = value;
      else targetBrand.parcelado[field] = value;

      const nextCfg = {
        ...currentCfg,
        brands: {
          ...currentCfg.brands,
          [brand]: targetBrand,
        },
      };
      const nextSettings: CompanySettings = {
        ...prev,
        cardFeesConfig: JSON.stringify(nextCfg),
      };
      if (brand === 'visa_master') {
        if (field === 'debito') {
          nextSettings.debitoFeeType = 'percent';
          nextSettings.debitoFeeValue = value;
        } else if (field === 'creditoVista') {
          nextSettings.creditoFeeType = 'percent';
          nextSettings.creditoFeeValue = value;
        } else if (field === '2') {
          nextSettings.parceladoFeeType = 'percent';
          nextSettings.parceladoFeeValue = value;
        }
      }
      return nextSettings;
    });
  };

  const restoreOfficialTonRates = () => {
    setIsDirty(true);
    setSettings(prev => ({
      ...prev,
      debitoFeeType: 'percent',
      debitoFeeValue: DEFAULT_TON_CARD_FEES_CONFIG.brands.visa_master.debito,
      creditoFeeType: 'percent',
      creditoFeeValue: DEFAULT_TON_CARD_FEES_CONFIG.brands.visa_master.creditoVista,
      parceladoFeeType: 'percent',
      parceladoFeeValue: DEFAULT_TON_CARD_FEES_CONFIG.brands.visa_master.parcelado['2'],
      cardFeesConfig: JSON.stringify({
        ...DEFAULT_TON_CARD_FEES_CONFIG,
        passCardFeeToCustomer: Boolean(prev.passCardFeeToCustomer),
      }),
    }));
    toast.success('Tabela Ton (R$ 6 mil a R$ 10 mil - Recebe na hora) aplicada! Clique em Salvar para confirmar.');
  };

  // Electron printer state
  const [isElectron, setIsElectron] = useState(false);
  const [availablePrinters, setAvailablePrinters] = useState<{ name: string; isDefault: boolean }[]>([]);
  const [electronPrinter, setElectronPrinter] = useState<string>('');

  // Delivery state
  const [storeCepInput, setStoreCepInput] = useState('');
  const [isGeocodingCep, setIsGeocodingCep] = useState(false);

  const parsedHours = useMemo((): Record<string, DayHours> => {
    try { return JSON.parse(settings.businessHours || '{}'); } catch { return {}; }
  }, [settings.businessHours]);

  const updateDayHours = (day: string, field: keyof DayHours, value: string | boolean) => {
    setIsDirty(true);
    const current: DayHours = parsedHours[day] || { open: false, from: '08:00', to: '22:00' };
    const updated = { ...parsedHours, [day]: { ...current, [field]: value } };
    setSettings(s => ({ ...s, businessHours: JSON.stringify(updated) }));
  };

  const parsedPayments = useMemo(() => {
    const raw = settings.acceptedPayments || '';
    return raw ? raw.split(',').map(p => p.trim()).filter(Boolean) : [];
  }, [settings.acceptedPayments]);

  const deliveryTiers = useMemo((): DeliveryTier[] => {
    try { return JSON.parse(settings.deliveryTiers || '[]'); } catch { return []; }
  }, [settings.deliveryTiers]);

  const updateDeliveryTiers = (tiers: DeliveryTier[]) => {
    setIsDirty(true);
    setSettings(s => ({ ...s, deliveryTiers: JSON.stringify(tiers) }));
  };

  const geocodeStoreCep = async () => {
    const clean = storeCepInput.replace(/\D/g, '');
    if (clean.length !== 8) { toast.warning('CEP inválido. Digite 8 dígitos.'); return; }
    setIsGeocodingCep(true);
    try {
      const res = await fetch(`https://brasilapi.com.br/api/cep/v2/${clean}`);
      if (!res.ok) throw new Error();
      const data = await res.json();
      // Primeiro a RUA no OpenStreetMap — a coordenada da BrasilAPI às vezes
      // é um ponto genérico do município (mesmo problema do catálogo); a dela
      // só entra se a rua não for achada.
      let lat: number | undefined;
      let lng: number | undefined;
      if (data.street) {
        for (const parts of [
          [data.street, data.neighborhood, data.city, data.state, 'Brasil'],
          [data.street, data.city, data.state, 'Brasil'],
        ].map(p => p.filter(Boolean))) {
          try {
            const q = encodeURIComponent(parts.join(', '));
            const nomRes = await fetch(`https://nominatim.openstreetmap.org/search?q=${q}&format=json&limit=1&countrycodes=br`, {
              headers: { 'Accept-Language': 'pt-BR' }
            });
            const nomData = await nomRes.json();
            if (nomData?.[0]?.lat && nomData?.[0]?.lon) {
              lat = parseFloat(nomData[0].lat);
              lng = parseFloat(nomData[0].lon);
              break;
            }
          } catch { /* tenta a próxima / BrasilAPI */ }
        }
      }
      if (!lat || !lng) {
        lat = data?.location?.coordinates?.latitude ? Number(data.location.coordinates.latitude) : undefined;
        lng = data?.location?.coordinates?.longitude ? Number(data.location.coordinates.longitude) : undefined;
      }

      if (lat && lng) {
        setIsDirty(true);
        setSettings(s => ({ ...s, storeLatitude: lat, storeLongitude: lng }));
        toast.success(`Localização salva: ${[data.street, data.neighborhood, data.city, data.state].filter(Boolean).join(', ')}`);
      } else {
        toast.error('Não foi possível obter coordenadas para este CEP. Tente um CEP de rua próximo.');
      }
    } catch {
      toast.error('CEP não encontrado. Verifique e tente novamente.');
    } finally {
      setIsGeocodingCep(false);
    }
  };

  const togglePayment = (p: string) => {
    setIsDirty(true);
    const curr = parsedPayments;
    const next = curr.includes(p) ? curr.filter(x => x !== p) : [...curr, p];
    setSettings(s => ({ ...s, acceptedPayments: next.join(',') }));
  };

  const allPermissions: { id: Permission; label: string }[] = [
    { id: 'dashboard', label: 'Início / Dashboard' },
    { id: 'pdv', label: 'PDV (Vendas)' },
    { id: 'produtos', label: 'Produtos' },
    { id: 'clientes', label: 'Clientes' },
    { id: 'pedidos', label: 'Pedidos' },
    { id: 'caixa', label: 'Caixa' },
    { id: 'relatorios', label: 'Relatórios' },
    { id: 'consumo', label: 'Consumo Interno' },
    { id: 'vendas', label: 'Vendas (Histórico)' },
    { id: 'configuracoes', label: 'Configurações' },
    { id: 'editar_produto', label: 'Editar Produto (Ação)' },
    { id: 'taxas_cartao', label: 'Taxas de Cartão' },
  ];
  
  // Safe access to build time
  const buildGeneratedAt = (() => {
    try {
      // @ts-ignore
      return new Date(__APP_BUILD_TIME__).toLocaleString('pt-BR');
    } catch (e) {
      return new Date().toLocaleString('pt-BR');
    }
  })();

  useEffect(() => {
    setSettings(getCompanySettings());
    setCategories(getCategories().sort((a, b) => a.name.localeCompare(b.name)));
    setUnits(getUnits());
    setUsers(getUsers());
    setRoles(getRoles());
    setIntegrations(getIntegrationSettings());
    const cs = getCompanySettings();
    const pctStr = (v: number | undefined, def: number) => String(v ?? def).replace('.', ',');
    setIfoodFeeInputs({
      fee: pctStr(cs.ifoodFeePct, 12),
      delivery: pctStr(cs.ifoodDeliveryFeePct, 23),
      payment: pctStr(cs.ifoodPaymentFeePct, 3.2),
    });

    // Detecta se está rodando no app Electron
    const isElectronEnv = /Electron\//.test(navigator.userAgent);
    if (isElectronEnv) {
      setIsElectron(true);
      const api = getElectronAPI();
      if (api) {
        Promise.all([api.getPrinters(), api.getSelectedPrinter()]).then(([printers, selected]) => {
          setAvailablePrinters((printers as any) || []);
          setElectronPrinter((selected as string) || '');
        }).catch(() => {});
      }
    }
  }, []);

  const syncEvents = useMemo(() => ['settingsUpdated', 'categoriesUpdated', 'unitsUpdated', 'usersUpdated', 'rolesUpdated'], []);
  useDataSync(syncEvents, () => {
    // Só atualiza o estado local se o usuário não tiver alterações pendentes (isDirty)
    if (!isDirty && activeTab === 'empresa') {
      setSettings(getCompanySettings());
    }
    
    // Categorias e Unidades geralmente não causam "lock" de digitação porque o estado do input é separado (newCategoryName)
    // Mas para garantir, podemos atualizar apenas se não estiver editando
    if (!editingCategoryId) {
      setCategories(getCategories().sort((a, b) => a.name.localeCompare(b.name)));
    }
    if (!editingUnitId) {
      setUnits(getUnits());
    }
    if (!editingUserId) {
      setUsers(getUsers());
    }
    if (!editingRoleId) {
      setRoles(getRoles());
    }
    if (activeTab !== 'integracoes') {
      setIntegrations(getIntegrationSettings());
    }
  });

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsUploading(true); // Reuse as a general loading state for save
    try {
      // O servidor não devolve mais a senha gerencial: campo preenchido = trocar,
      // vazio = manter a atual.
      const managerPasswordChanged = !!(settings.managerPassword || '').trim();

      const success = await saveCompanySettings(settings);
      if (!success) {
        throw new Error('Falha ao salvar no servidor');
      }
      if (managerPasswordChanged) setSettings(prev => ({ ...prev, managerPassword: '' }));
      
      // Force UI updates for layout and other components that depend on these labels
      window.dispatchEvent(new Event('companySettingsUpdated'));
      window.dispatchEvent(new Event('settingsUpdated'));

      setIsSaved(true);
      setManagerPasswordSaved(managerPasswordChanged);
      setIsDirty(false); // Reset dirty flag
      setTimeout(() => setIsSaved(false), 3000);
      if (managerPasswordChanged) {
        setTimeout(() => setManagerPasswordSaved(false), 3000);
      }
    } catch (error) {
      console.error('Erro ao salvar:', error);
      toast.error('Erro ao salvar as configurações.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setIsDirty(true);
      setIsUploading(true);
      const reader = new FileReader();
      reader.onloadend = () => {
        setSettings({ ...settings, logoUrl: reader.result as string });
        setIsUploading(false);
      };
      reader.onerror = () => {
        setIsUploading(false);
        toast.error('Erro ao carregar a imagem.');
      };
      reader.readAsDataURL(file);
    }
  };

  const handleInputChange = (field: keyof CompanySettings, value: string) => {
    setIsDirty(true);
    if (field === 'managerPassword') {
      setManagerPasswordSaved(false);
    }
    setSettings({ ...settings, [field]: value });
  };

  const handleSaveCategory = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCategoryName.trim()) return;
    
    let updated: Category[];
    if (editingCategoryId) {
      updated = categories.map(c => 
        c.id === editingCategoryId 
          ? { ...c, name: newCategoryName.trim(), description: newCategoryDesc.trim() }
          : c
      );
    } else {
      const newCategory: Category = {
        id: Date.now().toString(),
        name: newCategoryName.trim(),
        description: newCategoryDesc.trim()
      };
      updated = [...categories, newCategory];
    }
    
    setCategories(updated);
    saveCategories(updated);
    handleCancelEditCategory();
  };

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

  const handleDeleteCategory = (id: string) => {
    if (window.confirm('Tem certeza que deseja excluir esta categoria? Os produtos vinculados a ela ficarão sem categoria.')) {
      setPendingAuthAction({ type: 'deleteCategory', id });
    }
  };

  const handleSaveUnit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUnitName.trim() || !newUnitAbbr.trim()) return;
    
    let updated: Unit[];
    if (editingUnitId) {
      updated = units.map(u => 
        u.id === editingUnitId 
          ? { ...u, name: newUnitName.trim(), abbreviation: newUnitAbbr.trim() }
          : u
      );
    } else {
      const newUnit: Unit = {
        id: Date.now().toString(),
        name: newUnitName.trim(),
        abbreviation: newUnitAbbr.trim()
      };
      updated = [...units, newUnit];
    }
    
    setUnits(updated);
    saveUnits(updated);
    handleCancelEditUnit();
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

  const handleDeleteUnit = (id: string) => {
    if (window.confirm('Tem certeza que deseja excluir esta unidade?')) {
      setPendingAuthAction({ type: 'deleteUnit', id });
    }
  };

  const handleDeleteAllProducts = async () => {
    const products = getProducts();

    if (products.length === 0) {
      toast.warning('Não há produtos cadastrados para excluir.');
      return;
    }

    const confirmed = window.confirm(`Tem certeza que deseja excluir TODOS os ${products.length} produtos? Esta ação não pode ser desfeita.`);
    if (!confirmed) return;

    const typed = window.prompt('Digite EXCLUIR para confirmar a remoção total do catálogo.');
    if (typed !== 'EXCLUIR') {
      toast.error('Confirmação inválida. Nenhum produto foi excluído.');
      return;
    }

    setPendingAuthAction({ type: 'deleteAllProducts' });
  };

  // User Handlers
  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUser.name || !newUser.username || !newUser.roleId) return;

    let userToSave: User;
    if (editingUserId) {
      userToSave = { ...users.find(u => u.id === editingUserId)!, ...newUser as User };
    } else {
      userToSave = {
        id: Date.now().toString(),
        name: newUser.name!,
        username: newUser.username!,
        password: newUser.password || '123456',
        roleId: newUser.roleId!,
        active: newUser.active ?? true
      };
    }

    setUsers(prev => prev.some(u => u.id === userToSave.id)
      ? prev.map(u => u.id === userToSave.id ? userToSave : u)
      : [...prev, userToSave]
    );
    // Antes disso, uma falha aqui (rede, servidor fora) passava batido — o
    // formulário fechava normalmente e parecia ter salvo, mas a senha nova
    // nunca chegava no banco (o operador continuava logando com a antiga).
    const ok = await saveUser(userToSave);
    if (!ok) {
      toast.error('Não foi possível salvar o usuário. Verifique a conexão e tente novamente.');
      return;
    }
    if (newUser.password) {
      toast.success('Usuário salvo. A nova senha já vale para o próximo login.');
    }
    handleCancelEditUser();
  };

  const handleEditUser = (user: User) => {
    setEditingUserId(user.id);
    setNewUser(user);
  };

  const handleCancelEditUser = () => {
    setEditingUserId(null);
    setNewUser({ active: true });
  };

  const handleDeleteUser = (id: string) => {
    const userToDelete = users.find(u => u.id === id);
    if (userToDelete?.username === 'admin') {
      toast.error('O usuário administrador principal não pode ser excluído.');
      return;
    }
    
    if (window.confirm('Tem certeza que deseja excluir este usuário?')) {
      setPendingAuthAction({ type: 'deleteUser', id });
    }
  };

  // Role Handlers
  const handleSaveRole = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRole.name) return;

    let updated: Role[];
    if (editingRoleId) {
      updated = roles.map(r => 
        r.id === editingRoleId 
          ? { ...r, ...newRole as Role }
          : r
      );
    } else {
      const role: Role = {
        id: Date.now().toString(),
        name: newRole.name!,
        permissions: newRole.permissions || []
      };
      updated = [...roles, role];
    }

    setRoles(updated);
    saveRoles(updated);
    handleCancelEditRole();
  };

  const handleEditRole = (role: Role) => {
    setEditingRoleId(role.id);
    setNewRole(role);
  };

  const handleCancelEditRole = () => {
    setEditingRoleId(null);
    setNewRole({ permissions: [] });
  };

  const handleDeleteRole = (id: string) => {
    if (id === 'admin') {
      toast.error('O perfil Administrador não pode ser excluído.');
      return;
    }
    if (window.confirm('Tem certeza que deseja excluir este perfil?')) {
      setPendingAuthAction({ type: 'deleteRole', id });
    }
  };

  const togglePermission = (permId: Permission) => {
    const currentPerms = newRole.permissions || [];
    if (currentPerms.includes(permId)) {
      setNewRole({ ...newRole, permissions: currentPerms.filter(p => p !== permId) });
    } else {
      setNewRole({ ...newRole, permissions: [...currentPerms, permId] });
    }
  };

  const handleResetData = () => {
    setShowResetModal(false);
    setPendingAuthAction({ type: 'resetSystemData' });
  };

  const handleSyncData = async () => {
    setIsSyncing(true);
    try {
      await syncInitialData();
      setShowSyncModal(false);
      setSyncSuccess(true);
      setTimeout(() => setSyncSuccess(false), 3000);
    } catch (error) {
      console.error('Erro ao sincronizar:', error);
    } finally {
      setIsSyncing(false);
    }
  };

  return (
    <div className="w-full h-full animate-in fade-in duration-500">
      <div className="mb-4 sm:mb-6">
        <h2 className="text-[22px] sm:text-[28px] md:text-[32px] leading-none font-display font-extrabold text-zinc-900">Configurações</h2>
        <p className="text-xs sm:text-sm font-semibold text-stone-600 mt-1 sm:mt-1.5">Gerencie os dados da sua empresa, usuários, perfis, sistema e integrações.</p>
      </div>

      <div className="flex space-x-1.5 sm:space-x-2 mb-4 sm:mb-6 bg-white p-1 rounded-xl shadow-sm border border-gray-100 overflow-x-auto">
        <button 
          onClick={() => setActiveTab('empresa')} 
          className={`flex-1 py-2 sm:py-2.5 px-3 sm:px-4 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap flex items-center justify-center gap-1.5 sm:gap-2 ${activeTab === 'empresa' ? 'bg-mr-red text-white shadow' : 'text-gray-600 hover:bg-gray-50'}`}
        >
          <Store className="w-4 h-4" /> Dados da Empresa
        </button>
        <button 
          onClick={() => setActiveTab('usuarios')} 
          className={`flex-1 py-2 sm:py-2.5 px-3 sm:px-4 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap flex items-center justify-center gap-1.5 sm:gap-2 ${activeTab === 'usuarios' ? 'bg-mr-red text-white shadow' : 'text-gray-600 hover:bg-gray-50'}`}
        >
          <Users className="w-4 h-4" /> Usuários
        </button>
        <button 
          onClick={() => setActiveTab('perfis')} 
          className={`flex-1 py-2 sm:py-2.5 px-3 sm:px-4 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap flex items-center justify-center gap-1.5 sm:gap-2 ${activeTab === 'perfis' ? 'bg-mr-red text-white shadow' : 'text-gray-600 hover:bg-gray-50'}`}
        >
          <Shield className="w-4 h-4" /> Perfis
        </button>
        <button 
          onClick={() => setActiveTab('sistema')} 
          className={`flex-1 py-2 sm:py-2.5 px-3 sm:px-4 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap flex items-center justify-center gap-1.5 sm:gap-2 ${activeTab === 'sistema' ? 'bg-mr-red text-white shadow' : 'text-gray-600 hover:bg-gray-50'}`}
        >
          <Database className="w-4 h-4" /> Sistema
        </button>
        <button 
          onClick={() => setActiveTab('integracoes')} 
          className={`flex-1 py-2 sm:py-2.5 px-3 sm:px-4 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap flex items-center justify-center gap-1.5 sm:gap-2 ${activeTab === 'integracoes' ? 'bg-mr-red text-white shadow' : 'text-gray-600 hover:bg-gray-50'}`}
        >
          <Zap className="w-4 h-4" /> Integrações
        </button>
      </div>

      {activeTab === 'empresa' && (
        <Card className="rounded-[20px] border border-[#e7e5df] bg-white overflow-hidden">
          <CardHeader className="border-b border-gray-100 pb-4 bg-gray-50/50">
            <CardTitle className="text-lg flex items-center gap-2 text-gray-800">
              <Store className="w-5 h-5 text-mr-red" />
              Dados da Empresa
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 sm:p-6">
            <form onSubmit={handleSave} className="space-y-6">
              
              <div className="flex flex-col sm:flex-row gap-6 items-start">
                <div className="w-full sm:w-1/3 flex flex-col items-center space-y-4">
                  <div 
                    className="w-32 h-32 rounded-2xl border-2 border-dashed border-gray-300 flex items-center justify-center bg-gray-50 overflow-hidden relative group cursor-pointer"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {isUploading ? (
                      <div className="flex flex-col items-center justify-center">
                        <Loader2 className="w-8 h-8 text-mr-red animate-spin mb-2" />
                        <span className="text-xs text-gray-500 font-medium italic">Processando...</span>
                      </div>
                    ) : settings.logoUrl ? (
                      <>
                        <img src={settings.logoUrl} alt="Logo" className="w-full h-full object-contain" />
                        <div className="absolute inset-0 bg-black/50 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                          <Upload className="text-white w-8 h-8" />
                        </div>
                      </>
                    ) : (
                      <div className="text-center p-4">
                        <Upload className="w-8 h-8 text-gray-400 mx-auto mb-2" />
                        <span className="text-xs text-gray-500 font-medium">Upload Logo</span>
                      </div>
                    )}
                  </div>
                  <input 
                    type="file" 
                    ref={fileInputRef} 
                    onChange={handleImageUpload} 
                    accept="image/*" 
                    className="hidden" 
                  />
                  <p className="text-xs text-gray-500 text-center">
                    Recomendado: Imagem quadrada (PNG ou JPG).<br/>
                    Aparecerá no menu e no cupom.
                  </p>
                </div>

                <div className="w-full sm:w-2/3 space-y-4">
                  <div className="space-y-2">
                    <label className="text-xs font-extrabold text-zinc-700">Nome da Empresa *</label>
                    <Input 
                      required 
                      value={settings.name || ''} 
                      onChange={e => handleInputChange('name', e.target.value)} 
                      placeholder="Ex: MR Bebidas"
                      className="h-12 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red focus:border-mr-red"
                    />
                  </div>

                  <div className="space-y-2">
                    <label className="text-xs font-extrabold text-zinc-700">Subtítulo / Tipo de Negócio</label>
                    <Input 
                      value={settings.subtitle || ''} 
                      onChange={e => handleInputChange('subtitle', e.target.value)} 
                      placeholder="Ex: Distribuidora, Conveniência..."
                      className="h-12 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red focus:border-mr-red"
                    />
                  </div>

                  <div className="space-y-2">
                    <label className="text-xs font-extrabold text-zinc-700">CNPJ / CPF</label>
                    <Input 
                      value={settings.cnpj || ''} 
                      onChange={e => handleInputChange('cnpj', formatCpfCnpj(e.target.value))} 
                      placeholder="00.000.000/0000-00"
                      maxLength={18}
                      className="h-12 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red focus:border-mr-red"
                    />
                  </div>

                  <div className="space-y-2">
                    <label className="text-xs font-extrabold text-zinc-700">Telefone / WhatsApp</label>
                    <Input 
                      value={settings.phone || ''} 
                      onChange={e => handleInputChange('phone', formatPhone(e.target.value))} 
                      placeholder="(00) 00000-0000"
                      maxLength={15}
                      className="h-12 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red focus:border-mr-red"
                    />
                  </div>

                  <div className="space-y-2">
                    <label className="text-xs font-extrabold text-zinc-700">Endereço Completo / Subtítulo</label>
                    <Input
                      value={settings.address || ''}
                      onChange={e => handleInputChange('address', e.target.value)}
                      placeholder="Rua, Número, Bairro - Cidade/UF"
                      className="h-12 rounded-xl bg-gray-50 border-gray-200 focus:bg-white focus:ring-mr-red focus:border-mr-red"
                    />
                  </div>
                </div>
              </div>

              {/* Manager Password */}
              <div className="border border-amber-200 bg-amber-50/50 rounded-2xl p-4 sm:p-6">
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-10 h-10 rounded-xl bg-amber-100 flex items-center justify-center shrink-0">
                    <Lock className="w-5 h-5 text-amber-700" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-amber-900">Senha Gerencial</h3>
                    <p className="text-xs text-amber-700">Exigida para fechar o caixa, cancelar venda/item e excluir ou zerar dados sensíveis. Por segurança a senha atual não é exibida — digite uma nova só se quiser trocá-la; em branco mantém a atual.</p>
                  </div>
                </div>
                <div className="max-w-xs">
                  <Input
                    type="password"
                    value={settings.managerPassword || ''}
                    onChange={e => handleInputChange('managerPassword', e.target.value)}
                    placeholder="Nova senha gerencial (opcional)"
                    autoComplete="new-password"
                    className="h-12 rounded-xl bg-white border-amber-200 focus:ring-amber-400 focus:border-amber-400"
                  />
                  {managerPasswordSaved && (
                    <div className="mt-2 flex items-center gap-2 text-sm font-semibold text-green-700">
                      <CheckCircle2 className="w-4 h-4" />
                      Senha Gerencial salva com sucesso.
                    </div>
                  )}
                </div>
              </div>

              {/* Limite de desconto sem autorização — Sprint 1 da auditoria do PDV */}
              <div className="border border-amber-200 bg-amber-50/50 rounded-2xl p-4 sm:p-6">
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-10 h-10 rounded-xl bg-amber-100 flex items-center justify-center shrink-0">
                    <Lock className="w-5 h-5 text-amber-700" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-amber-900">Limite de Desconto sem Autorização</h3>
                    <p className="text-xs text-amber-700">Desconto (ou preço manual fora da camada) acima deste limite exige a Senha Gerencial no PDV. Deixe em branco/zero para desativar.</p>
                  </div>
                </div>
                <div className="flex gap-2 max-w-xs mb-3">
                  {(['percent', 'fixed'] as const).map(t => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => { setIsDirty(true); setSettings(s => ({ ...s, discountAuthThresholdType: t })); }}
                      className={`flex-1 py-2 rounded-xl border-2 text-sm font-bold transition-all ${(settings.discountAuthThresholdType ?? 'percent') === t ? 'border-amber-500 bg-amber-100 text-amber-800' : 'border-gray-200 text-gray-500'}`}
                    >
                      {t === 'percent' ? '% Porcentagem' : 'R$ Valor Fixo'}
                    </button>
                  ))}
                </div>
                <div className="relative max-w-xs">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 text-sm font-medium">
                    {(settings.discountAuthThresholdType ?? 'percent') === 'percent' ? '%' : 'R$'}
                  </span>
                  {(settings.discountAuthThresholdType ?? 'percent') === 'fixed' ? (
                    <Input
                      type="text"
                      inputMode="numeric"
                      value={(settings.discountAuthThresholdValue ?? 0) > 0 ? (settings.discountAuthThresholdValue ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : ''}
                      onChange={e => { const f = formatCurrencyInput(e.target.value); setIsDirty(true); setSettings(s => ({ ...s, discountAuthThresholdValue: parseCurrency(f) })); }}
                      className="h-12 pl-9 rounded-xl bg-white border-amber-200 focus:ring-amber-400 focus:border-amber-400"
                      placeholder="0,00"
                    />
                  ) : (
                    <Input
                      type="number"
                      min="0"
                      step="0.1"
                      value={settings.discountAuthThresholdValue ?? ''}
                      onChange={e => { setIsDirty(true); setSettings(s => ({ ...s, discountAuthThresholdValue: parseFloat(e.target.value) || 0 })); }}
                      className="h-12 pl-9 rounded-xl bg-white border-amber-200 focus:ring-amber-400 focus:border-amber-400"
                      placeholder="0"
                    />
                  )}
                </div>
              </div>

              <div className="border border-blue-200 bg-blue-50/40 rounded-2xl p-4 sm:p-6">
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-10 h-10 rounded-xl bg-blue-100 flex items-center justify-center shrink-0">
                    <Tags className="w-5 h-5 text-blue-700" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-blue-900">Nomes dos Campos de Preço</h3>
                    <p className="text-xs text-blue-700">Personalize como os campos aparecem no cadastro de produtos e no PDV.</p>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <label className="text-xs font-extrabold text-zinc-700">Seção Varejo</label>
                    <Input value={settings.retailSectionLabel || ''} onChange={e => handleInputChange('retailSectionLabel', e.target.value)} placeholder="Ex: Varejo" className="h-12 rounded-xl bg-white border-blue-200 focus:ring-blue-400 focus:border-blue-400" />
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-extrabold text-zinc-700">Seção Atacado</label>
                    <Input value={settings.wholesaleSectionLabel || ''} onChange={e => handleInputChange('wholesaleSectionLabel', e.target.value)} placeholder="Ex: Atacado" className="h-12 rounded-xl bg-white border-blue-200 focus:ring-blue-400 focus:border-blue-400" />
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-extrabold text-zinc-700">Campo de Custo</label>
                    <Input value={settings.costPriceLabel || ''} onChange={e => handleInputChange('costPriceLabel', e.target.value)} placeholder="Ex: Preço de Custo Varejo" className="h-12 rounded-xl bg-white border-blue-200 focus:ring-blue-400 focus:border-blue-400" />
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-extrabold text-zinc-700">Campo de Varejo</label>
                    <Input value={settings.retailPriceLabel || ''} onChange={e => handleInputChange('retailPriceLabel', e.target.value)} placeholder="Ex: Preço Unitário Varejo" className="h-12 rounded-xl bg-white border-blue-200 focus:ring-blue-400 focus:border-blue-400" />
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-extrabold text-zinc-700">Campo de Atacado</label>
                    <Input value={settings.wholesalePriceLabel || ''} onChange={e => handleInputChange('wholesalePriceLabel', e.target.value)} placeholder="Ex: Preço Unitário Atacado" className="h-12 rounded-xl bg-white border-blue-200 focus:ring-blue-400 focus:border-blue-400" />
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-extrabold text-zinc-700">Campo de Atacarejo</label>
                      <button
                        type="button"
                        onClick={() => setSettings(s => ({ ...s, atacarejoEnabled: s.atacarejoEnabled === false ? true : false }))}
                        className={`relative shrink-0 w-9 h-5 rounded-full transition-colors ${settings.atacarejoEnabled !== false ? 'bg-mr-red' : 'bg-gray-300'}`}
                        title={settings.atacarejoEnabled !== false ? 'Usado no cadastro de produto — clique pra desativar' : 'Oculto no cadastro de produto — clique pra ativar'}
                      >
                        <span className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${settings.atacarejoEnabled !== false ? 'translate-x-4' : ''}`} />
                      </button>
                    </div>
                    <Input value={settings.atacarejoPriceLabel || ''} onChange={e => handleInputChange('atacarejoPriceLabel', e.target.value)} placeholder="Ex: Preço Atacarejo" disabled={settings.atacarejoEnabled === false} className="h-12 rounded-xl bg-white border-blue-200 focus:ring-blue-400 focus:border-blue-400 disabled:opacity-50" />
                    {settings.atacarejoEnabled === false && (
                      <p className="text-xs text-gray-500">Desativado — não aparece mais no cadastro de produto.</p>
                    )}
                  </div>
                </div>
              </div>

              <div className="border border-emerald-300 bg-gradient-to-br from-emerald-50/70 via-white to-lime-50/50 rounded-2xl p-4 sm:p-6 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 font-black text-xs tracking-tight shadow-sm">
                      TON
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-sm sm:text-base font-black text-gray-900">Taxas de Cartão — Maquininha Ton</h3>
                        <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300">
                          Plano 6.000 a 10.000 · Recebe na hora
                        </span>
                      </div>
                      <p className="text-xs text-gray-600 mt-0.5">
                        Mesmo sem repassar a taxa para o cliente, o sistema calcula internamente em toda venda o valor líquido que você vai receber da máquina.
                      </p>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={restoreOfficialTonRates}
                    className="rounded-xl border-emerald-300 text-emerald-800 hover:bg-emerald-50 font-bold text-xs shrink-0"
                  >
                    <RefreshCcw className="w-3.5 h-3.5 mr-1.5" />
                    Restaurar Tabela Ton (6k–10k)
                  </Button>
                </div>

                {/* Opção de Repassar ou Não a Taxa para o Cliente */}
                <div className={`rounded-2xl border-2 p-4 transition-all ${
                  settings.passCardFeeToCustomer
                    ? 'border-amber-400 bg-amber-50/70'
                    : 'border-emerald-300 bg-white shadow-sm'
                }`}>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-black uppercase tracking-wider ${
                          settings.passCardFeeToCustomer
                            ? 'bg-amber-200 text-amber-900'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}>
                          {settings.passCardFeeToCustomer ? 'Repassando ao cliente' : 'Taxa absorvida (Uso interno)'}
                        </span>
                        <h4 className="text-sm font-extrabold text-gray-900">
                          Passar a taxa da maquininha para o cliente?
                        </h4>
                      </div>
                      <p className="text-xs text-gray-600 leading-relaxed">
                        {settings.passCardFeeToCustomer
                          ? 'ATIVADO: O valor da taxa do cartão é somado ao total cobrado do cliente no PDV. Você recebe 100% do valor base dos produtos.'
                          : 'DESATIVADO: O cliente paga exatamente o preço normal do produto (sem acréscimo). Em toda venda no PDV, Vendas, Caixa e Relatórios você vê o valor exato que vai cair da máquina Ton.'}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setIsDirty(true);
                          setSettings(s => ({ ...s, passCardFeeToCustomer: false }));
                        }}
                        className={`px-3.5 py-2 rounded-xl text-xs font-black transition-all border-2 ${
                          !settings.passCardFeeToCustomer
                            ? 'border-emerald-600 bg-emerald-600 text-white shadow-sm'
                            : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
                        }`}
                      >
                        Não repassar (Só interno)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsDirty(true);
                          setSettings(s => ({ ...s, passCardFeeToCustomer: true }));
                        }}
                        className={`px-3.5 py-2 rounded-xl text-xs font-black transition-all border-2 ${
                          settings.passCardFeeToCustomer
                            ? 'border-amber-500 bg-amber-500 text-zinc-950 shadow-sm'
                            : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
                        }`}
                      >
                        Sim, repassar pro cliente
                      </button>
                    </div>
                  </div>
                </div>

                {/* Abas de Bandeira: Mastercard e Visa vs Elo e Amex */}
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex p-1 rounded-xl bg-gray-100 border border-gray-200">
                      {(['visa_master', 'elo_amex'] as const).map(brandKey => {
                        const active = selectedCardBrandTab === brandKey;
                        const bCfg = cardFeesCfg.brands[brandKey];
                        return (
                          <button
                            key={brandKey}
                            type="button"
                            onClick={() => setSelectedCardBrandTab(brandKey)}
                            className={`px-4 py-2 rounded-lg text-xs font-black transition-all ${
                              active
                                ? 'bg-white text-emerald-900 shadow-sm border border-emerald-200'
                                : 'text-gray-600 hover:text-gray-900'
                            }`}
                          >
                            {bCfg.label}
                            <span className="ml-1.5 text-[10px] font-bold text-emerald-700">
                              (Déb {bCfg.debito.toFixed(2).replace('.', ',')}% · Créd {bCfg.creditoVista.toFixed(2).replace('.', ',')}%)
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    <span className="text-[11px] font-semibold text-gray-500">
                      Recebimento: <b className="text-emerald-700">Na hora</b>
                    </span>
                  </div>

                  {(() => {
                    const activeBrand = cardFeesCfg.brands[selectedCardBrandTab];
                    const sampleDebitoNet = 100 - activeBrand.debito;
                    const sampleCreditoNet = 100 - activeBrand.creditoVista;
                    const sampleParcelado2x = activeBrand.parcelado['2'] ?? 7.18;
                    const sampleParcelado2xNet = 100 - sampleParcelado2x;

                    return (
                      <div className="space-y-4">
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                          {/* Débito */}
                          <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-2.5">
                            <div className="flex items-center justify-between">
                              <h4 className="text-xs font-black uppercase tracking-wider text-gray-700 flex items-center gap-2">
                                <span className="w-2.5 h-2.5 rounded-full bg-blue-500 inline-block" />
                                Débito ({activeBrand.label})
                              </h4>
                              <span className="text-xs font-black text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md">
                                {activeBrand.debito.toFixed(2).replace('.', ',')}%
                              </span>
                            </div>
                            <div className="relative">
                              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm font-bold">%</span>
                              <Input
                                type="number"
                                min="0"
                                step="0.01"
                                value={activeBrand.debito}
                                onChange={e => updateTonBrandRate(selectedCardBrandTab, 'debito', parseFloat(e.target.value) || 0)}
                                className="h-11 pl-8 rounded-xl font-bold"
                              />
                            </div>
                            <p className="text-[11px] text-gray-600 font-medium">
                              Venda R$ 100,00 → Taxa <b className="text-red-600">-R$ {activeBrand.debito.toFixed(2).replace('.', ',')}</b> · Recebe da máquina: <b className="text-emerald-700">R$ {sampleDebitoNet.toFixed(2).replace('.', ',')}</b>
                            </p>
                          </div>

                          {/* Crédito à vista */}
                          <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-2.5">
                            <div className="flex items-center justify-between">
                              <h4 className="text-xs font-black uppercase tracking-wider text-gray-700 flex items-center gap-2">
                                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" />
                                Crédito à Vista (1x)
                              </h4>
                              <span className="text-xs font-black text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md">
                                {activeBrand.creditoVista.toFixed(2).replace('.', ',')}%
                              </span>
                            </div>
                            <div className="relative">
                              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm font-bold">%</span>
                              <Input
                                type="number"
                                min="0"
                                step="0.01"
                                value={activeBrand.creditoVista}
                                onChange={e => updateTonBrandRate(selectedCardBrandTab, 'creditoVista', parseFloat(e.target.value) || 0)}
                                className="h-11 pl-8 rounded-xl font-bold"
                              />
                            </div>
                            <p className="text-[11px] text-gray-600 font-medium">
                              Venda R$ 100,00 → Taxa <b className="text-red-600">-R$ {activeBrand.creditoVista.toFixed(2).replace('.', ',')}</b> · Recebe da máquina: <b className="text-emerald-700">R$ {sampleCreditoNet.toFixed(2).replace('.', ',')}</b>
                            </p>
                          </div>

                          {/* Crédito Parcelado 2x */}
                          <div className="bg-white rounded-xl border border-gray-200 p-4 space-y-2.5">
                            <div className="flex items-center justify-between">
                              <h4 className="text-xs font-black uppercase tracking-wider text-gray-700 flex items-center gap-2">
                                <span className="w-2.5 h-2.5 rounded-full bg-amber-500 inline-block" />
                                Crédito Parcelado (2x padrão)
                              </h4>
                              <span className="text-xs font-black text-amber-800 bg-amber-50 px-2 py-0.5 rounded-md">
                                {sampleParcelado2x.toFixed(2).replace('.', ',')}%
                              </span>
                            </div>
                            <div className="relative">
                              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm font-bold">%</span>
                              <Input
                                type="number"
                                min="0"
                                step="0.01"
                                value={sampleParcelado2x}
                                onChange={e => updateTonBrandRate(selectedCardBrandTab, '2', parseFloat(e.target.value) || 0)}
                                className="h-11 pl-8 rounded-xl font-bold"
                              />
                            </div>
                            <p className="text-[11px] text-gray-600 font-medium">
                              Venda R$ 100,00 → Taxa <b className="text-red-600">-R$ {sampleParcelado2x.toFixed(2).replace('.', ',')}</b> · Recebe da máquina: <b className="text-emerald-700">R$ {sampleParcelado2xNet.toFixed(2).replace('.', ',')}</b>
                            </p>
                          </div>
                        </div>

                        {/* Tabela completa de parcelamento 2x a 21x */}
                        <div className="bg-white rounded-xl border border-gray-200 p-4">
                          <div className="flex items-center justify-between gap-2">
                            <div>
                              <h4 className="text-xs font-black uppercase tracking-wider text-gray-800">
                                Tabela de Parcelamento Ton (2x a 21x) — {activeBrand.label}
                              </h4>
                              <p className="text-[11px] text-gray-500">
                                Ao escolher "Crédito Parcelado" no PDV, você pode selecionar o número de parcelas (2x até 21x).
                              </p>
                            </div>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => setShowAllInstallmentsCfg(v => !v)}
                              className="text-xs font-bold text-emerald-700 hover:bg-emerald-50"
                            >
                              {showAllInstallmentsCfg ? 'Ocultar parcelas (2x–21x)' : 'Ver / Editar todas (2x–21x)'}
                            </Button>
                          </div>

                          {showAllInstallmentsCfg && (
                            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-2.5 mt-4 pt-3 border-t border-gray-100">
                              {Array.from({ length: 20 }, (_, i) => String(i + 2)).map(inst => {
                                const pct = Number(activeBrand.parcelado[inst] ?? 0);
                                return (
                                  <div key={inst} className="rounded-xl border border-gray-200 bg-gray-50/60 p-2.5">
                                    <div className="flex items-center justify-between mb-1">
                                      <span className="text-xs font-black text-gray-800">Crédito {inst}x</span>
                                      <span className="text-[10px] font-bold text-emerald-700">
                                        Recebe R$ {(100 - pct).toFixed(2).replace('.', ',')}
                                      </span>
                                    </div>
                                    <div className="relative">
                                      <Input
                                        type="number"
                                        min="0"
                                        step="0.01"
                                        value={pct}
                                        onChange={e => updateTonBrandRate(selectedCardBrandTab, inst, parseFloat(e.target.value) || 0)}
                                        className="h-9 pr-7 text-xs font-bold bg-white rounded-lg"
                                      />
                                      <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 text-xs font-bold">%</span>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>

              <div className="border border-emerald-200 bg-emerald-50/40 rounded-2xl p-4 sm:p-6">
                <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                  <div>
                    <div className="flex items-center gap-3 mb-2">
                      <div className="w-10 h-10 rounded-xl bg-emerald-100 flex items-center justify-center shrink-0">
                        <Globe className="w-5 h-5 text-emerald-700" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-emerald-900">Versão do Sistema</h3>
                        <p className="text-xs text-emerald-700">
                          Compare estas informações com o outro PC para confirmar se ambos estão usando o mesmo build.
                        </p>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-4">
                      <div className="rounded-xl border border-emerald-200 bg-white px-4 py-3">
                        <p className="text-[11px] font-bold uppercase tracking-wide text-emerald-700">Versão</p>
                        <p className="text-base font-black text-gray-900">{__APP_VERSION__}</p>
                      </div>
                      <div className="rounded-xl border border-emerald-200 bg-white px-4 py-3">
                        <p className="text-[11px] font-bold uppercase tracking-wide text-emerald-700">Build</p>
                        <p className="text-base font-black text-gray-900">{__APP_BUILD_ID__}</p>
                      </div>
                      <div className="rounded-xl border border-emerald-200 bg-white px-4 py-3">
                        <p className="text-[11px] font-bold uppercase tracking-wide text-emerald-700">Gerado em</p>
                        <p className="text-sm font-bold text-gray-900">{buildGeneratedAt}</p>
                      </div>
                    </div>
                  </div>

                  <div className="md:w-[220px] shrink-0">
                    <Button
                      type="button"
                      onClick={() => window.location.reload()}
                      className="w-full h-12 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow-sm"
                    >
                      <RefreshCcw className="w-4 h-4 mr-2" />
                      Atualizar Página
                    </Button>
                    <p className="mt-2 text-[11px] leading-4 text-emerald-800">
                      Se um PC mostrar build diferente, recarregue esta página nele e confira novamente.
                    </p>
                  </div>
                </div>
              </div>

              {/* Impressão */}
              <div className="border border-orange-200 bg-orange-50/40 rounded-2xl p-4 sm:p-6">
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-10 h-10 rounded-xl bg-orange-100 flex items-center justify-center shrink-0">
                    <Printer className="w-5 h-5 text-orange-700" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-orange-900">Impressão</h3>
                    <p className="text-xs text-orange-700">Configurações de impressão automática ao finalizar vendas no PDV.</p>
                  </div>
                </div>

                <div className="flex items-center justify-between py-3 border-b border-orange-100">
                  <div>
                    <p className="text-sm font-semibold text-gray-900">Imprimir automaticamente ao finalizar venda</p>
                    <p className="text-xs text-gray-500 mt-0.5">O comprovante é enviado para impressão assim que a venda é confirmada no PDV</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSettings(s => ({ ...s, autoPrint: !s.autoPrint }))}
                    className={`relative shrink-0 w-12 h-6 rounded-full transition-colors ${settings.autoPrint ? 'bg-mr-red' : 'bg-gray-300'}`}
                  >
                    <span className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${settings.autoPrint ? 'translate-x-6' : ''}`} />
                  </button>
                </div>

                <div className="flex items-center justify-between py-3 border-b border-orange-100">
                  <div>
                    <p className="text-sm font-semibold text-gray-900">Mostrar botão Bluetooth na tela de venda finalizada</p>
                    <p className="text-xs text-gray-500 mt-0.5">Exibe o botão de impressão via Bluetooth na tela de confirmação do PDV</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSettings(s => ({ ...s, showBluetoothPrint: !s.showBluetoothPrint }))}
                    className={`relative shrink-0 w-12 h-6 rounded-full transition-colors ${settings.showBluetoothPrint ? 'bg-mr-red' : 'bg-gray-300'}`}
                  >
                    <span className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${settings.showBluetoothPrint ? 'translate-x-6' : ''}`} />
                  </button>
                </div>

                <div className="flex items-center justify-between py-3 border-b border-orange-100">
                  <div>
                    <p className="text-sm font-semibold text-gray-900">Mostrar botão USB na tela de venda finalizada</p>
                    <p className="text-xs text-gray-500 mt-0.5">Exibe o botão de impressão via USB Serial na tela de confirmação do PDV</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSettings(s => ({ ...s, showUsbPrint: !s.showUsbPrint }))}
                    className={`relative shrink-0 w-12 h-6 rounded-full transition-colors ${settings.showUsbPrint ? 'bg-mr-red' : 'bg-gray-300'}`}
                  >
                    <span className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${settings.showUsbPrint ? 'translate-x-6' : ''}`} />
                  </button>
                </div>

                {/* Seletor de impressora — só aparece no app desktop Electron */}
                {isElectron && (
                  <div className="mt-4 pt-4 border-t border-orange-100 space-y-2">
                    <p className="text-sm font-semibold text-gray-800 flex items-center gap-2">
                      <Printer className="w-4 h-4 text-orange-600" />
                      Impressora do app desktop
                    </p>
                    <select
                      value={electronPrinter}
                      onChange={async (e) => {
                        const name = e.target.value;
                        setElectronPrinter(name);
                        await getElectronAPI()?.setPrinter(name);
                        toast.success(name ? `Impressora definida: ${name}` : 'Usando impressora padrão do sistema');
                      }}
                      className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-orange-400"
                    >
                      <option value="">— Impressora padrão do sistema —</option>
                      {availablePrinters.map(p => (
                        <option key={p.name} value={p.name}>
                          {p.name}{p.isDefault ? ' ✓ padrão' : ''}
                        </option>
                      ))}
                    </select>
                    <p className="text-xs text-gray-500">
                      Impressão vai direto para esta impressora sem abrir diálogo.
                    </p>
                  </div>
                )}

                {settings.autoPrint && (
                  <div className="pt-4 space-y-4">
                    <p className="text-sm font-medium text-gray-700">Tipo de impressora</p>
                    <div className="flex flex-col gap-2">
                      {([
                        { value: 'browser', label: 'Impressora do sistema (USB/Rede)', desc: 'Envia direto para a impressora padrão do Windows sem abrir diálogo — desde que o sistema seja aberto pelo atalho de impressão direta abaixo.' },
                        { value: 'bluetooth', label: 'Bluetooth ESC/POS', desc: 'Impressora térmica sem fio via Bluetooth. Não abre diálogo — envia diretamente para a impressora pareada.' },
                      ] as const).map(opt => (
                        <label
                          key={opt.value}
                          className={`flex items-start gap-3 p-3 rounded-xl border-2 cursor-pointer transition-colors ${(settings.printMode ?? 'browser') === opt.value ? 'border-mr-red bg-red-50' : 'border-gray-200 hover:border-gray-300'}`}
                        >
                          <input
                            type="radio"
                            name="printMode"
                            value={opt.value}
                            checked={(settings.printMode ?? 'browser') === opt.value}
                            onChange={() => setSettings(s => ({ ...s, printMode: opt.value as 'browser' | 'bluetooth' | 'usb' }))}
                            className="mt-0.5 accent-mr-red"
                          />
                          <div>
                            <p className="font-medium text-gray-900 text-sm">{opt.label}</p>
                            <p className="text-xs text-gray-500 mt-0.5">{opt.desc}</p>
                          </div>
                        </label>
                      ))}
                    </div>

                    {(settings.printMode === 'browser' || settings.printMode === 'usb' || !settings.printMode) && (
                      <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-3">
                        <div>
                          <p className="text-sm font-semibold text-amber-900">Configuração única — impressão sem diálogo</p>
                          <p className="text-xs text-amber-700 mt-1">
                            Certifique-se de que a <strong>POS-80 é a impressora padrão</strong> no Windows, depois escolha como abrir o sistema:
                          </p>
                        </div>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <a
                            href="/api/print/shortcut-desktop"
                            download="Criar Atalho Geladao Sul.vbs"
                            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold transition-colors"
                          >
                            <Download className="w-4 h-4" />
                            Criar atalho na área de trabalho
                          </a>
                          <a
                            href="/api/print/shortcut"
                            download="Geladao Sul - Impressao Direta.bat"
                            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-amber-400 text-amber-700 hover:bg-amber-100 text-sm font-semibold transition-colors"
                          >
                            <Download className="w-4 h-4" />
                            Baixar como .bat
                          </a>
                        </div>
                        <p className="text-xs text-amber-600">
                          <strong>Atalho na área de trabalho:</strong> baixe, dê duplo clique uma vez para criar — depois use o ícone criado para abrir o sistema.<br />
                          <strong>.bat:</strong> salve na área de trabalho e use sempre para abrir o sistema.
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Catálogo Online */}
              <div className="border border-teal-200 bg-teal-50/40 rounded-2xl p-4 sm:p-6">
                <div className="flex items-center justify-between gap-3 mb-4">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-teal-100 flex items-center justify-center shrink-0">
                      <Clock className="w-5 h-5 text-teal-700" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-teal-900">Catálogo Online</h3>
                      <p className="text-xs text-teal-700">Informações exibidas no catálogo público (horários, pagamentos, descrição).</p>
                    </div>
                  </div>
                </div>

                {/* Toggle aceitar pedidos */}
                <div className={`flex items-center justify-between rounded-xl px-4 py-3 mb-5 border ${settings.catalogOnline !== false ? 'bg-teal-50 border-teal-200' : 'bg-red-50 border-red-200'}`}>
                  <div>
                    <p className={`text-sm font-bold ${settings.catalogOnline !== false ? 'text-teal-800' : 'text-red-700'}`}>
                      {settings.catalogOnline !== false ? 'Pedidos habilitados' : 'Pedidos desativados'}
                    </p>
                    <p className={`text-xs mt-0.5 ${settings.catalogOnline !== false ? 'text-teal-600' : 'text-red-500'}`}>
                      {settings.catalogOnline !== false
                        ? 'Clientes podem montar carrinho e enviar pedidos.'
                        : 'Catálogo em modo somente leitura — clientes só visualizam.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => { setIsDirty(true); setSettings(s => ({ ...s, catalogOnline: s.catalogOnline === false ? true : false })); }}
                    className={`relative w-12 h-6 rounded-full transition-colors shrink-0 ${settings.catalogOnline !== false ? 'bg-teal-500' : 'bg-red-400'}`}
                  >
                    <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${settings.catalogOnline !== false ? 'translate-x-6' : 'translate-x-0.5'}`} />
                  </button>
                </div>

                {/* Entrega grátis só a partir de um valor em produtos */}
                <div className="space-y-2 mb-5">
                  <label htmlFor="catalog-min-order" className="text-xs font-extrabold text-zinc-700">Entrega grátis a partir de (R$)</label>
                  <div className="flex items-center gap-2">
                    <Input
                      id="catalog-min-order"
                      type="number"
                      inputMode="decimal"
                      min={0}
                      step="0.01"
                      value={settings.freeDeliveryMinOrder ?? 30}
                      onChange={e => { setIsDirty(true); setSettings(s => ({ ...s, freeDeliveryMinOrder: e.target.value === '' ? 0 : Math.max(0, Number(e.target.value) || 0) })); }}
                      className="h-10 w-32 rounded-xl"
                    />
                    <span className="text-xs text-gray-500">0 = faixa grátis sempre grátis</span>
                  </div>
                  <p className="text-xs text-gray-400">Vale para a faixa de entrega com taxa R$ 0 (ex.: até 1 km). Abaixo desse valor em produtos, o cliente paga a taxa da próxima faixa; o catálogo mostra quanto falta para a entrega grátis. Retirada e outras faixas não têm mínimo.</p>
                </div>

                <div className="space-y-5">
                  {/* Descrição */}
                  <div className="space-y-2">
                    <label className="text-xs font-extrabold text-zinc-700">Descrição do Negócio</label>
                    <textarea
                      value={settings.businessDescription || ''}
                      onChange={e => { setIsDirty(true); setSettings(s => ({ ...s, businessDescription: e.target.value })); }}
                      placeholder="Ex: Bebidas geladas, delivery rápido..."
                      rows={3}
                      className="w-full px-3 py-2.5 rounded-xl bg-white border border-teal-200 focus:outline-none focus:ring-2 focus:ring-teal-400 text-sm resize-none"
                    />
                  </div>

                  {/* Formas de pagamento */}
                  <div className="space-y-2">
                    <label className="text-xs font-extrabold text-zinc-700">Formas de Pagamento Aceitas</label>
                    <div className="flex flex-wrap gap-2">
                      {PAYMENT_OPTIONS.map(p => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => togglePayment(p)}
                          className={`px-3 py-1.5 rounded-xl text-sm font-medium border-2 transition-all ${parsedPayments.includes(p) ? 'border-teal-500 bg-teal-50 text-teal-700' : 'border-gray-200 text-gray-500 hover:border-gray-300'}`}
                        >{p}</button>
                      ))}
                    </div>
                  </div>

                  {/* Horários */}
                  <div className="space-y-2">
                    <label className="text-xs font-extrabold text-zinc-700">Horário de Funcionamento</label>
                    <div className="rounded-xl border border-teal-100 bg-white overflow-hidden">
                      {DAYS_CFG.map(({ key, label }, i) => {
                        const day: DayHours = parsedHours[key] || { open: false, from: '08:00', to: '22:00' };
                        return (
                          <div key={key} className={`flex items-center gap-2 sm:gap-3 px-3 py-2.5 ${i < DAYS_CFG.length - 1 ? 'border-b border-gray-100' : ''}`}>
                            <span className="w-16 sm:w-20 text-xs font-extrabold text-zinc-700 shrink-0">{label}</span>
                            <button
                              type="button"
                              onClick={() => updateDayHours(key, 'open', !day.open)}
                              className={`w-[68px] py-1 rounded-xl text-xs font-bold transition-all shrink-0 ${day.open ? 'bg-teal-500 text-white' : 'bg-gray-200 text-gray-500'}`}
                            >
                              {day.open ? 'Aberto' : 'Fechado'}
                            </button>
                            {day.open && (
                              <div className="flex items-center gap-1 flex-1">
                                <input
                                  type="time"
                                  value={day.from || '08:00'}
                                  onChange={e => updateDayHours(key, 'from', e.target.value)}
                                  className="flex-1 min-w-0 h-8 px-2 rounded-lg border border-gray-200 bg-gray-50 text-sm font-medium focus:outline-none focus:ring-1 focus:ring-teal-400"
                                />
                                <span className="text-gray-400 text-xs shrink-0">às</span>
                                <input
                                  type="time"
                                  value={day.to || '22:00'}
                                  onChange={e => updateDayHours(key, 'to', e.target.value)}
                                  className="flex-1 min-w-0 h-8 px-2 rounded-lg border border-gray-200 bg-gray-50 text-sm font-medium focus:outline-none focus:ring-1 focus:ring-teal-400"
                                />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {/* Delivery Configuration */}
              <div className="border border-green-200 bg-green-50/40 rounded-2xl p-4 sm:p-6 space-y-5">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-green-100 flex items-center justify-center shrink-0">
                      <Truck className="w-5 h-5 text-green-700" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-green-900">Entrega por Raio (CEP)</h3>
                      <p className="text-xs text-green-700">Configure faixas de frete por distância. O catálogo calculará automaticamente.</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => { setIsDirty(true); setSettings(s => ({ ...s, deliveryEnabled: !s.deliveryEnabled })); }}
                    className={`relative w-12 h-6 rounded-full transition-colors shrink-0 ${settings.deliveryEnabled ? 'bg-green-500' : 'bg-gray-300'}`}
                  >
                    <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${settings.deliveryEnabled ? 'translate-x-6' : 'translate-x-0.5'}`} />
                  </button>
                </div>

                {settings.deliveryEnabled && (
                  <div className="space-y-4">
                    {/* Store Location */}
                    <div className="space-y-2">
                      <label className="text-xs font-extrabold text-zinc-700 flex items-center gap-2">
                        <Navigation className="w-4 h-4 text-green-600" />
                        CEP da Loja (ponto de partida)
                      </label>
                      <div className="flex gap-2">
                        <Input
                          type="text"
                          inputMode="numeric"
                          value={storeCepInput}
                          onChange={e => setStoreCepInput(e.target.value.replace(/\D/g, '').replace(/^(\d{5})(\d)/, '$1-$2').slice(0, 9))}
                          placeholder="00000-000"
                          maxLength={9}
                          className="h-10 rounded-xl bg-white border-green-200 focus:border-green-400 focus:ring-green-300 flex-1"
                        />
                        <Button
                          type="button"
                          onClick={geocodeStoreCep}
                          disabled={isGeocodingCep}
                          className="h-10 px-4 rounded-xl bg-green-600 hover:bg-green-700 text-white text-sm font-semibold gap-2 shrink-0"
                        >
                          {isGeocodingCep ? <Loader2 className="w-4 h-4 animate-spin" /> : <MapPin className="w-4 h-4" />}
                          Localizar
                        </Button>
                      </div>
                      {settings.storeLatitude && settings.storeLongitude && (
                        <p className="text-xs text-green-700 font-medium">
                          ✓ Coordenadas salvas: {settings.storeLatitude.toFixed(5)}, {settings.storeLongitude.toFixed(5)}
                        </p>
                      )}
                      {!settings.storeLatitude && (
                        <p className="text-xs text-amber-600">Informe o CEP da loja e clique em Localizar para ativar o cálculo de frete.</p>
                      )}
                    </div>

                    {/* Horário limite da entrega */}
                    <div className="space-y-2">
                      <label className="text-xs font-extrabold text-zinc-700">Entrega até</label>
                      <div className="flex items-center gap-2">
                        <Input
                          type="time"
                          value={settings.deliveryUntil || ''}
                          onChange={e => setSettings(s => ({ ...s, deliveryUntil: e.target.value }))}
                          className="h-10 w-32 rounded-xl bg-white border-green-200 focus:border-green-400 focus:ring-green-300"
                        />
                        {settings.deliveryUntil && (
                          <button
                            type="button"
                            onClick={() => setSettings(s => ({ ...s, deliveryUntil: '' }))}
                            className="text-xs font-semibold text-gray-400 hover:text-red-500"
                          >
                            Sem limite
                          </button>
                        )}
                      </div>
                      <p className="text-xs text-gray-400">
                        {settings.deliveryUntil
                          ? `Depois das ${settings.deliveryUntil} o catálogo ainda aceita o pedido, mas a entrega e a taxa ficam "a combinar" com o atendente.`
                          : 'Vazio = entrega com taxa automática em todo o horário de funcionamento.'}
                      </p>
                    </div>

                    {/* Delivery Tiers */}
                    <div className="space-y-2">
                      <label className="text-xs font-extrabold text-zinc-700">Faixas de Entrega</label>
                      {deliveryTiers.length === 0 && (
                        <p className="text-xs text-gray-400 italic">Nenhuma faixa cadastrada. Adicione abaixo.</p>
                      )}
                      <div className="space-y-2">
                        {/* Na ordem gravada: o idx precisa ser o mesmo do array que
                            é editado (antes ordenava só na tela e a edição caía em
                            outra faixa). Ordena ao sair do campo de km. */}
                        {deliveryTiers.map((tier, idx) => (
                            <div key={idx} className="flex items-center gap-2 bg-white rounded-xl border border-green-100 px-3 py-2">
                              <span className="text-xs text-gray-500 shrink-0">Até</span>
                              <input
                                type="number"
                                min="0.1"
                                step="0.1"
                                value={tier.maxKm || ''}
                                onChange={e => {
                                  const updated = deliveryTiers.map((t, i) => i === idx ? { ...t, maxKm: parseFloat(e.target.value) || 0 } : t);
                                  updateDeliveryTiers(updated);
                                }}
                                onBlur={() => updateDeliveryTiers([...deliveryTiers].sort((a, b) => a.maxKm - b.maxKm))}
                                className="w-16 h-8 text-center text-sm font-bold border border-gray-200 rounded-lg bg-gray-50 focus:outline-none focus:ring-1 focus:ring-green-400"
                              />
                              <span className="text-xs text-gray-500 shrink-0">km →</span>
                              <span className="text-xs text-gray-500 shrink-0">R$</span>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                value={tier.fee || ''}
                                placeholder="Grátis"
                                onChange={e => {
                                  const updated = deliveryTiers.map((t, i) => i === idx ? { ...t, fee: parseFloat(e.target.value) || 0 } : t);
                                  updateDeliveryTiers(updated);
                                }}
                                className="w-20 h-8 text-center text-sm font-bold border border-gray-200 rounded-lg bg-gray-50 focus:outline-none focus:ring-1 focus:ring-green-400"
                              />
                              <button
                                type="button"
                                onClick={() => updateDeliveryTiers(deliveryTiers.filter((_, i) => i !== idx))}
                                className="ml-auto p-1 rounded-lg text-gray-300 hover:text-red-500 hover:bg-red-50 transition-all"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => updateDeliveryTiers([...deliveryTiers, { maxKm: 5, fee: 0 }])}
                        className="flex items-center gap-1.5 text-xs font-semibold text-green-700 hover:text-green-800 mt-1"
                      >
                        <Plus className="w-4 h-4" /> Adicionar faixa
                      </button>
                      {deliveryTiers.length > 0 && (
                        <p className="text-xs text-gray-400 mt-1">
                          Pedidos fora da maior faixa ({Math.max(...deliveryTiers.map(t => t.maxKm))} km) receberão a mensagem "Ainda não entregamos na sua região".
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="pt-4 border-t border-gray-100 flex justify-end">
                <Button
                  type="submit"
                  disabled={isUploading}
                  className="h-12 px-8 rounded-xl bg-mr-red hover:bg-mr-red-dark text-white font-bold shadow-md disabled:opacity-50"
                >
                  {isUploading ? (
                    <Loader2 className="w-5 h-5 mr-2 animate-spin" />
                  ) : (
                    <Save className="w-5 h-5 mr-2" />
                  )}
                  {isUploading ? 'Salvando...' : 'Salvar Configurações'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {activeTab === 'categorias' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="md:col-span-1">
            <Card className="rounded-[20px] border border-[#e7e5df] bg-white">
              <CardHeader className="border-b border-gray-100 pb-4 bg-gray-50/50">
                <CardTitle className="text-lg flex items-center gap-2 text-gray-800">
                  {editingCategoryId ? <Edit className="w-5 h-5 text-mr-red" /> : <Plus className="w-5 h-5 text-mr-red" />}
                  {editingCategoryId ? 'Editar Categoria' : 'Nova Categoria'}
                </CardTitle>
              </CardHeader>
              <CardContent className="p-4 sm:p-6">
                <form onSubmit={handleSaveCategory} className="space-y-4">
                  <div className="space-y-2">
                    <label className="text-xs font-extrabold text-zinc-700">Nome da Categoria *</label>
                    <Input 
                      required 
                      value={newCategoryName} 
                      onChange={e => setNewCategoryName(e.target.value)} 
                      placeholder="Ex: Cervejas"
                      className="h-12 rounded-xl bg-gray-50 border-gray-200"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-extrabold text-zinc-700">Descrição (Opcional)</label>
                    <Input 
                      value={newCategoryDesc} 
                      onChange={e => setNewCategoryDesc(e.target.value)} 
                      placeholder="Ex: Cervejas artesanais e comuns"
                      className="h-12 rounded-xl bg-gray-50 border-gray-200"
                    />
                  </div>
                  <div className="flex gap-2 pt-2">
                    {editingCategoryId && (
                      <Button type="button" variant="outline" onClick={handleCancelEditCategory} className="flex-1 h-12 rounded-xl border-gray-200 text-gray-600">
                        Cancelar
                      </Button>
                    )}
                    <Button type="submit" className="flex-1 h-12 rounded-xl bg-mr-red hover:bg-mr-red-dark text-white font-bold">
                      {editingCategoryId ? 'Salvar' : 'Adicionar'}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          </div>
          <div className="md:col-span-2">
            <Card className="rounded-[20px] border border-[#e7e5df] bg-white h-full">
              <CardHeader className="border-b border-gray-100 pb-4 bg-gray-50/50">
                <CardTitle className="text-lg flex items-center gap-2 text-gray-800">
                  <Tags className="w-5 h-5 text-mr-red" />
                  Categorias Cadastradas
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {categories.length > 0 ? (
                  <ul className="divide-y divide-gray-100">
                    {categories.map(category => (
                      <li key={category.id} className="p-4 flex items-center justify-between hover:bg-gray-50 transition-colors">
                        <div>
                          <p className="font-semibold text-gray-900">{category.name}</p>
                          {category.description && <p className="text-sm text-gray-500">{category.description}</p>}
                        </div>
                        <div className="flex gap-1">
                          <Button 
                            variant="ghost" 
                            size="icon" 
                            onClick={() => handleEditCategory(category)}
                            className="text-blue-500 hover:text-blue-700 hover:bg-blue-50"
                          >
                            <Edit className="w-5 h-5" />
                          </Button>
                          <Button 
                            variant="ghost" 
                            size="icon" 
                            onClick={() => handleDeleteCategory(category.id)}
                            className="text-red-500 hover:text-red-700 hover:bg-red-50"
                          >
                            <Trash2 className="w-5 h-5" />
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="p-8 text-center text-gray-500">
                    Nenhuma categoria cadastrada ainda.
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {activeTab === 'unidades' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="md:col-span-1">
            <Card className="rounded-[20px] border border-[#e7e5df] bg-white">
              <CardHeader className="border-b border-gray-100 pb-4 bg-gray-50/50">
                <CardTitle className="text-lg flex items-center gap-2 text-gray-800">
                  {editingUnitId ? <Edit className="w-5 h-5 text-mr-red" /> : <Plus className="w-5 h-5 text-mr-red" />}
                  {editingUnitId ? 'Editar Unidade' : 'Nova Unidade'}
                </CardTitle>
              </CardHeader>
              <CardContent className="p-4 sm:p-6">
                <form onSubmit={handleSaveUnit} className="space-y-4">
                  <div className="space-y-2">
                    <label className="text-xs font-extrabold text-zinc-700">Nome da Unidade *</label>
                    <Input 
                      required 
                      value={newUnitName} 
                      onChange={e => setNewUnitName(e.target.value)} 
                      placeholder="Ex: Quilograma"
                      className="h-12 rounded-xl bg-gray-50 border-gray-200"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-extrabold text-zinc-700">Sigla *</label>
                    <Input 
                      required 
                      value={newUnitAbbr} 
                      onChange={e => setNewUnitAbbr(e.target.value)} 
                      placeholder="Ex: kg"
                      maxLength={5}
                      className="h-12 rounded-xl bg-gray-50 border-gray-200"
                    />
                  </div>
                  <div className="flex gap-2 pt-2">
                    {editingUnitId && (
                      <Button type="button" variant="outline" onClick={handleCancelEditUnit} className="flex-1 h-12 rounded-xl border-gray-200 text-gray-600">
                        Cancelar
                      </Button>
                    )}
                    <Button type="submit" className="flex-1 h-12 rounded-xl bg-mr-red hover:bg-mr-red-dark text-white font-bold">
                      {editingUnitId ? 'Salvar' : 'Adicionar'}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          </div>
          <div className="md:col-span-2">
            <Card className="rounded-[20px] border border-[#e7e5df] bg-white h-full">
              <CardHeader className="border-b border-gray-100 pb-4 bg-gray-50/50">
                <CardTitle className="text-lg flex items-center gap-2 text-gray-800">
                  <Ruler className="w-5 h-5 text-mr-red" />
                  Unidades Cadastradas
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {units.length > 0 ? (
                  <ul className="divide-y divide-gray-100">
                    {units.map(unit => (
                      <li key={unit.id} className="p-4 flex items-center justify-between hover:bg-gray-50 transition-colors">
                        <div>
                          <p className="font-semibold text-gray-900">{unit.name}</p>
                          <p className="text-sm text-gray-500">Sigla: <span className="font-mono bg-gray-100 px-1.5 py-0.5 rounded text-gray-700">{unit.abbreviation}</span></p>
                        </div>
                        <div className="flex gap-1">
                          <Button 
                            variant="ghost" 
                            size="icon" 
                            onClick={() => handleEditUnit(unit)}
                            className="text-blue-500 hover:text-blue-700 hover:bg-blue-50"
                          >
                            <Edit className="w-5 h-5" />
                          </Button>
                          <Button 
                            variant="ghost" 
                            size="icon" 
                            onClick={() => handleDeleteUnit(unit.id)}
                            className="text-red-500 hover:text-red-700 hover:bg-red-50"
                          >
                            <Trash2 className="w-5 h-5" />
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="p-8 text-center text-gray-500">
                    Nenhuma unidade cadastrada ainda.
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {activeTab === 'usuarios' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="md:col-span-1">
            <Card className="rounded-[20px] border border-[#e7e5df] bg-white">
              <CardHeader className="border-b border-gray-100 pb-4 bg-gray-50/50">
                <CardTitle className="text-lg flex items-center gap-2 text-gray-800">
                  {editingUserId ? <Edit className="w-5 h-5 text-mr-red" /> : <UserPlus className="w-5 h-5 text-mr-red" />}
                  {editingUserId ? 'Editar Usuário' : 'Novo Usuário'}
                </CardTitle>
              </CardHeader>
              <CardContent className="p-4 sm:p-6">
                <form onSubmit={handleSaveUser} className="space-y-4">
                  <div className="space-y-2">
                    <label className="text-xs font-extrabold text-zinc-700">Nome Completo *</label>
                    <Input 
                      required 
                      value={newUser.name || ''} 
                      onChange={e => setNewUser({...newUser, name: e.target.value})} 
                      placeholder="Ex: João Silva"
                      className="h-12 rounded-xl bg-gray-50 border-gray-200"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-extrabold text-zinc-700">Usuário (Login) *</label>
                    <Input 
                      required 
                      value={newUser.username || ''} 
                      onChange={e => setNewUser({...newUser, username: e.target.value})} 
                      placeholder="Ex: joao.silva"
                      className="h-12 rounded-xl bg-gray-50 border-gray-200"
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-extrabold text-zinc-700">Senha {editingUserId ? '(Deixe em branco para manter)' : '*'}</label>
                    <div className="relative">
                      <Input 
                        type={showUserPassword ? "text" : "password"}
                        required={!editingUserId}
                        value={newUser.password || ''} 
                        onChange={e => setNewUser({...newUser, password: e.target.value})} 
                        placeholder="******"
                        className="h-12 rounded-xl bg-gray-50 border-gray-200 pr-12"
                      />
                      <button
                        type="button"
                        onClick={() => setShowUserPassword(!showUserPassword)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 transition-colors p-1"
                      >
                        {showUserPassword ? <EyeOff size={20} /> : <Eye size={20} />}
                      </button>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-extrabold text-zinc-700">Perfil de Acesso *</label>
                    <select 
                      required 
                      className="w-full h-12 rounded-xl bg-gray-50 border-gray-200 px-4 focus:ring-2 focus:ring-mr-red outline-none"
                      value={newUser.roleId || ''}
                      onChange={e => setNewUser({...newUser, roleId: e.target.value})}
                    >
                      <option value="">Selecione um perfil</option>
                      {roles.map(role => (
                        <option key={role.id} value={role.id}>{role.name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="flex items-center gap-2 py-2">
                    <input 
                      type="checkbox" 
                      id="userActive"
                      checked={newUser.active}
                      onChange={e => setNewUser({...newUser, active: e.target.checked})}
                      className="w-4 h-4 text-mr-red rounded focus:ring-mr-red"
                    />
                    <label htmlFor="userActive" className="text-sm font-medium text-gray-700">Usuário Ativo</label>
                  </div>
                  <div className="flex gap-2 pt-2">
                    {editingUserId && (
                      <Button type="button" variant="outline" onClick={handleCancelEditUser} className="flex-1 h-12 rounded-xl border-gray-200 text-gray-600">
                        Cancelar
                      </Button>
                    )}
                    <Button type="submit" className="flex-1 h-12 rounded-xl bg-mr-red hover:bg-mr-red-dark text-white font-bold">
                      {editingUserId ? 'Salvar' : 'Adicionar'}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          </div>
          <div className="md:col-span-2">
            <Card className="rounded-[20px] border border-[#e7e5df] bg-white h-full">
              <CardHeader className="border-b border-gray-100 pb-4 bg-gray-50/50">
                <CardTitle className="text-lg flex items-center gap-2 text-gray-800">
                  <Users className="w-5 h-5 text-mr-red" />
                  Usuários Cadastrados
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {users.length > 0 ? (
                  <ul className="divide-y divide-gray-100">
                    {users.map(user => (
                      <li key={user.id} className="p-4 flex items-center justify-between hover:bg-gray-50 transition-colors">
                        <div className="flex items-center gap-3">
                          <div className={`w-10 h-10 rounded-full flex items-center justify-center font-bold text-white ${user.active ? 'bg-mr-red' : 'bg-gray-300'}`}>
                            {user.name.charAt(0).toUpperCase()}
                          </div>
                          <div>
                            <p className="font-semibold text-gray-900">{user.name} <span className="text-xs font-normal text-gray-500">(@{user.username})</span></p>
                            <p className="text-xs text-gray-500 flex items-center gap-1">
                              <Shield className="w-3 h-3" /> {roles.find(r => r.id === user.roleId)?.name || 'Sem Perfil'}
                              {!user.active && <span className="ml-2 text-red-500 font-bold">• Inativo</span>}
                            </p>
                          </div>
                        </div>
                        <div className="flex gap-1">
                          <Button 
                            variant="ghost" 
                            size="icon" 
                            onClick={() => handleEditUser(user)}
                            className="text-blue-500 hover:text-blue-700 hover:bg-blue-50"
                          >
                            <Edit className="w-5 h-5" />
                          </Button>
                          <Button 
                            variant="ghost" 
                            size="icon" 
                            onClick={() => handleDeleteUser(user.id)}
                            className="text-red-500 hover:text-red-700 hover:bg-red-50"
                          >
                            <Trash2 className="w-5 h-5" />
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="p-8 text-center text-gray-500">
                    Nenhum usuário cadastrado ainda.
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {activeTab === 'perfis' && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="md:col-span-1">
            <Card className="rounded-[20px] border border-[#e7e5df] bg-white">
              <CardHeader className="border-b border-gray-100 pb-4 bg-gray-50/50">
                <CardTitle className="text-lg flex items-center gap-2 text-gray-800">
                  {editingRoleId ? <Edit className="w-5 h-5 text-mr-red" /> : <ShieldCheck className="w-5 h-5 text-mr-red" />}
                  {editingRoleId ? 'Editar Perfil' : 'Novo Perfil'}
                </CardTitle>
              </CardHeader>
              <CardContent className="p-4 sm:p-6">
                <form onSubmit={handleSaveRole} className="space-y-4">
                  <div className="space-y-2">
                    <label className="text-xs font-extrabold text-zinc-700">Nome do Perfil *</label>
                    <Input 
                      required 
                      value={newRole.name || ''} 
                      onChange={e => setNewRole({...newRole, name: e.target.value})} 
                      placeholder="Ex: Gerente"
                      className="h-12 rounded-xl bg-gray-50 border-gray-200"
                      disabled={editingRoleId === 'admin'}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-extrabold text-zinc-700 mb-2 block">Permissões de Acesso</label>
                    <div className="space-y-2 max-h-[300px] overflow-y-auto p-2 border border-gray-100 rounded-xl bg-gray-50/50">
                      {allPermissions.map(perm => (
                        <div key={perm.id} className="flex items-center gap-2">
                          <input 
                            type="checkbox" 
                            id={`perm-${perm.id}`}
                            checked={newRole.permissions?.includes(perm.id)}
                            onChange={() => togglePermission(perm.id)}
                            className="w-4 h-4 text-mr-red rounded focus:ring-mr-red"
                            disabled={editingRoleId === 'admin'}
                          />
                          <label htmlFor={`perm-${perm.id}`} className="text-sm text-gray-700 cursor-pointer">{perm.label}</label>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="flex gap-2 pt-2">
                    {editingRoleId && (
                      <Button type="button" variant="outline" onClick={handleCancelEditRole} className="flex-1 h-12 rounded-xl border-gray-200 text-gray-600">
                        Cancelar
                      </Button>
                    )}
                    <Button 
                      type="submit" 
                      className="flex-1 h-12 rounded-xl bg-mr-red hover:bg-mr-red-dark text-white font-bold"
                      disabled={editingRoleId === 'admin'}
                    >
                      {editingRoleId ? 'Salvar' : 'Adicionar'}
                    </Button>
                  </div>
                  {editingRoleId === 'admin' && (
                    <p className="text-[10px] text-orange-600 font-medium">O perfil Administrador possui todas as permissões e não pode ser alterado.</p>
                  )}
                </form>
              </CardContent>
            </Card>
          </div>
          <div className="md:col-span-2">
            <Card className="rounded-[20px] border border-[#e7e5df] bg-white h-full">
              <CardHeader className="border-b border-gray-100 pb-4 bg-gray-50/50">
                <CardTitle className="text-lg flex items-center gap-2 text-gray-800">
                  <Shield className="w-5 h-5 text-mr-red" />
                  Perfis Cadastrados
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {roles.length > 0 ? (
                  <ul className="divide-y divide-gray-100">
                    {roles.map(role => (
                      <li key={role.id} className="p-4 flex items-center justify-between hover:bg-gray-50 transition-colors">
                        <div>
                          <p className="font-semibold text-gray-900 flex items-center gap-2">
                            {role.name}
                            {role.id === 'admin' && <Lock className="w-3 h-3 text-gray-400" />}
                          </p>
                          <p className="text-xs text-gray-500">
                            {role.permissions.length} permissões atribuídas
                          </p>
                        </div>
                        <div className="flex gap-1">
                          <Button 
                            variant="ghost" 
                            size="icon" 
                            onClick={() => handleEditRole(role)}
                            className="text-blue-500 hover:text-blue-700 hover:bg-blue-50"
                          >
                            <Edit className="w-5 h-5" />
                          </Button>
                          {role.id !== 'admin' && (
                            <Button 
                              variant="ghost" 
                              size="icon" 
                              onClick={() => handleDeleteRole(role.id)}
                              className="text-red-500 hover:text-red-700 hover:bg-red-50"
                            >
                              <Trash2 className="w-5 h-5" />
                            </Button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="p-8 text-center text-gray-500">
                    Nenhum perfil cadastrado ainda.
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {activeTab === 'sistema' && (
        <div className="space-y-6">
          <Card className="rounded-[20px] border border-[#e7e5df] bg-white overflow-hidden border border-gray-100">
            <CardHeader className="border-b border-gray-100 pb-4 bg-gray-50/50">
              <CardTitle className="text-lg flex items-center gap-2 text-gray-800">
                <Monitor className="w-5 h-5" />
                Menu
              </CardTitle>
            </CardHeader>
            <CardContent className="p-4 sm:p-6">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h3 className="text-base font-semibold text-gray-900">Mostrar PDV 2 no menu</h3>
                  <p className="text-sm text-gray-500 mt-1 max-w-xl">
                    Desligado, a opção "PDV 2" some do menu lateral de todos os usuários. As vendas feitas nele continuam normais.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.pdv2Enabled !== false}
                  disabled={isTogglingPdv2}
                  onClick={async () => {
                    // Salva na hora (esta aba não tem botão Salvar) — o menu atualiza em todos os terminais.
                    const next = getCompanySettings().pdv2Enabled === false;
                    setIsTogglingPdv2(true);
                    try {
                      const ok = await saveCompanySettings({ ...getCompanySettings(), pdv2Enabled: next });
                      if (!ok) { toast.error('Não foi possível salvar. Tente novamente.'); return; }
                      setSettings(s => ({ ...s, pdv2Enabled: next }));
                      toast.success(next ? 'PDV 2 voltou a aparecer no menu.' : 'PDV 2 escondido do menu.');
                    } finally {
                      setIsTogglingPdv2(false);
                    }
                  }}
                  className={`relative shrink-0 w-12 h-7 rounded-full transition-colors disabled:opacity-60 ${settings.pdv2Enabled !== false ? 'bg-mr-red' : 'bg-gray-300'}`}
                  title={settings.pdv2Enabled !== false ? 'Visível no menu — clique pra esconder' : 'Escondido do menu — clique pra mostrar'}
                >
                  <span className={`absolute top-1 left-1 w-5 h-5 bg-white rounded-full shadow transition-transform ${settings.pdv2Enabled !== false ? 'translate-x-5' : ''}`} />
                </button>
              </div>
            </CardContent>
          </Card>

          <Card className="rounded-[20px] border border-[#e7e5df] bg-white overflow-hidden border border-blue-100">
            <CardHeader className="border-b border-blue-100 pb-4 bg-blue-50/30">
              <CardTitle className="text-lg flex items-center gap-2 text-blue-700">
                <Database className="w-5 h-5" />
                Sincronização e Organização
              </CardTitle>
            </CardHeader>
            <CardContent className="p-4 sm:p-6 space-y-6 sm:space-y-8">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div>
                  <h3 className="text-lg font-semibold text-gray-900">Renumerar Códigos</h3>
                  <p className="text-sm text-gray-500 mt-1 max-w-xl">
                    Esta ação irá organizar seu catálogo, atribuindo números sequenciais a todos os produtos que ainda não possuem código ou possuem códigos duplicados.
                  </p>
                </div>
                <Button
                  onClick={async () => {
                    if(window.confirm('Isso vai reorganizar e atribuir códigos a todos os produtos sem código. Continuar?')) {
                      const ok = await assignInternalCodes();
                      if (ok) toast.success('Códigos gerados e renumerados com sucesso!');
                      else toast.error('Erro ao renumerar códigos. Tente novamente.');
                    }
                  }}
                  className="bg-white border-2 border-blue-600 text-blue-600 hover:bg-blue-50 font-bold h-12 px-6 rounded-xl shrink-0"
                >
                  # Renumerar Códigos
                </Button>
              </div>

              <div className="pt-8 border-t border-gray-100 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div>
                  <h3 className="text-lg font-semibold text-gray-900">Importar Catálogo Completo</h3>
                  <p className="text-sm text-gray-500 mt-1 max-w-xl">
                    Esta ação irá carregar todos os 260+ produtos e categorias pré-definidos para o seu banco de dados. 
                    <strong className="text-gray-900 block mt-1">Isso garante que todos os itens apareçam em todos os dispositivos.</strong>
                  </p>
                </div>
                <Button 
                  onClick={() => setShowSyncModal(true)}
                  className="bg-blue-600 hover:bg-blue-700 text-white font-bold h-12 px-6 rounded-xl shrink-0"
                >
                  <Download className="w-5 h-5 mr-2" /> Sincronizar Tudo
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card className="rounded-[20px] border border-[#e7e5df] bg-white overflow-hidden border border-red-100">
            <CardHeader className="border-b border-red-100 pb-4 bg-red-50/30">
              <CardTitle className="text-lg flex items-center gap-2 text-red-700">
                <AlertTriangle className="w-5 h-5" />
                Zona de Perigo
              </CardTitle>
            </CardHeader>
            <CardContent className="p-4 sm:p-6">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div>
                  <h3 className="text-lg font-semibold text-gray-900">Zerar Dados do Sistema</h3>
                  <p className="text-sm text-gray-500 mt-1 max-w-xl">
                    Esta ação irá apagar permanentemente todos os registros de vendas, fluxo de caixa, pedidos e consumos internos. 
                    <strong className="text-gray-900 block mt-1">Produtos, categorias, unidades de medida e clientes NÃO serão apagados.</strong>
                  </p>
                </div>
                <Button 
                  onClick={() => setShowResetModal(true)}
                  className="bg-red-600 hover:bg-red-700 text-white font-bold h-12 px-6 rounded-xl shrink-0"
                >
                  <Trash2 className="w-5 h-5 mr-2" /> Zerar Dados
                </Button>
              </div>
              <div className="pt-8 mt-8 border-t border-red-100 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div>
                  <h3 className="text-lg font-semibold text-gray-900">Excluir Todos os Produtos</h3>
                  <p className="text-sm text-gray-500 mt-1 max-w-xl">
                    Esta ação irá apagar permanentemente todo o catálogo de produtos e seus históricos de compra relacionados.
                    <strong className="text-gray-900 block mt-1">Categorias, unidades, clientes, vendas e demais dados não serão apagados.</strong>
                  </p>
                </div>
                <Button
                  onClick={handleDeleteAllProducts}
                  disabled={isDeletingAllProducts}
                  className="bg-red-700 hover:bg-red-800 text-white font-bold h-12 px-6 rounded-xl shrink-0"
                >
                  <Trash2 className="w-5 h-5 mr-2" /> {isDeletingAllProducts ? 'Excluindo Produtos...' : 'Excluir Produtos'}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {activeTab === 'integracoes' && (
        <div className="space-y-6">
          <Card className="rounded-[20px] border border-[#e7e5df] bg-white overflow-hidden border border-mr-red/10">
            <CardHeader className="border-b border-gray-100 pb-4 bg-gray-50/50 flex flex-row items-center justify-between">
              <CardTitle className="text-lg flex items-center gap-2 text-gray-800 font-bold">
                <div className="w-8 h-8 rounded-lg bg-red-600 flex items-center justify-center text-white text-[10px] uppercase font-black">iF</div>
                Configurações iFood
              </CardTitle>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Status:</span>
                <button 
                  onClick={() => {
                    const updated = { ...integrations, ifood: { ...integrations.ifood, active: !integrations.ifood.active } };
                    setIntegrations(updated);
                    saveIntegrationSettings(updated);
                  }}
                  className={`px-3 py-1 rounded-full text-[10px] font-bold uppercase transition-all shadow-sm ${integrations.ifood.active ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'}`}
                >
                  {integrations.ifood.active ? 'Ativo' : 'Inativo'}
                </button>
              </div>
            </CardHeader>
            <CardContent className="p-4 sm:p-6">
              <div className="mb-6 p-4 rounded-xl bg-red-50 border border-red-100 flex items-center justify-between gap-4">
                <div className="flex-1">
                  <h4 className="text-sm font-bold text-red-900 mb-1">Ainda não tem credenciais?</h4>
                  <p className="text-xs text-red-700">Acesse o portal do iFood para gerar suas chaves de API.</p>
                </div>
                <a 
                  href="https://developer.ifood.com.br/" 
                  target="_blank" 
                  rel="noopener noreferrer"
                  className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white text-xs font-black uppercase tracking-tighter rounded-lg transition-colors flex items-center gap-2 shadow-sm"
                >
                  <ExternalLink className="w-3 h-3" />
                  Obter Credenciais
                </a>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-2">
                  <label className="text-xs font-extrabold text-zinc-700">Client ID iFood</label>
                  <Input 
                    value={integrations.ifood.clientId} 
                    onChange={e => {
                      const updated = { ...integrations, ifood: { ...integrations.ifood, clientId: e.target.value } };
                      setIntegrations(updated);
                      saveIntegrationSettings(updated);
                    }} 
                    placeholder="Seu Client ID"
                    className="h-12 rounded-xl bg-gray-50 border-gray-200"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-xs font-extrabold text-zinc-700">Client Secret iFood</label>
                  <Input 
                    type="password"
                    value={integrations.ifood.clientSecret} 
                    onChange={e => {
                      const updated = { ...integrations, ifood: { ...integrations.ifood, clientSecret: e.target.value } };
                      setIntegrations(updated);
                      saveIntegrationSettings(updated);
                    }} 
                    placeholder="••••••••••••"
                    className="h-12 rounded-xl bg-gray-50 border-gray-200"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-xs font-extrabold text-zinc-700">Merchant ID (Loja)</label>
                  <Input 
                    value={integrations.ifood.merchantId} 
                    onChange={e => {
                      const updated = { ...integrations, ifood: { ...integrations.ifood, merchantId: e.target.value } };
                      setIntegrations(updated);
                      saveIntegrationSettings(updated);
                    }} 
                    placeholder="ID da sua loja no iFood"
                    className="h-12 rounded-xl bg-gray-50 border-gray-200"
                  />
                </div>
              </div>
              <p className="mt-4 text-xs text-gray-400 italic">
                * Obtenha estas credenciais no portal de desenvolvedores do iFood (developer.ifood.com.br).
              </p>

              {/* Taxas do iFood — usadas no cálculo de preço do cadastro de produto */}
              <div className="mt-6 pt-5 border-t border-gray-100">
                <h4 className="text-sm font-bold text-gray-800 mb-1">Taxas do iFood</h4>
                <p className="text-xs text-gray-400 mb-4">
                  Usadas no cadastro de produto para calcular quanto você recebe em cada venda no iFood.
                </p>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {([
                    { key: 'fee' as const,      label: 'Comissão — entrega própria', hint: 'Plano Básico (você entrega)' },
                    { key: 'delivery' as const, label: 'Comissão — entregador iFood', hint: 'Plano Entrega (entregadores do iFood)' },
                    { key: 'payment' as const,  label: 'Taxa de pagamento online',    hint: 'Cobrada sobre pagamentos pelo app' },
                  ]).map(({ key, label, hint }) => (
                    <div key={key} className="space-y-2">
                      <label className="text-xs font-extrabold text-zinc-700">{label}</label>
                      <div className="relative">
                        <Input
                          value={ifoodFeeInputs[key]}
                          onChange={e => setIfoodFeeInputs(prev => ({ ...prev, [key]: e.target.value.replace(/[^0-9.,]/g, '') }))}
                          onBlur={() => {
                            const parsed = parseFloat(ifoodFeeInputs[key].replace(',', '.'));
                            const value = Number.isFinite(parsed) && parsed >= 0 && parsed < 100 ? parsed : null;
                            if (value === null) return;
                            const cs = getCompanySettings();
                            const fieldMap = { fee: 'ifoodFeePct', delivery: 'ifoodDeliveryFeePct', payment: 'ifoodPaymentFeePct' } as const;
                            if (cs[fieldMap[key]] === value) return;
                            saveCompanySettings({ ...cs, [fieldMap[key]]: value });
                            toast.success('Taxa iFood salva.');
                          }}
                          inputMode="decimal"
                          placeholder="0"
                          className="h-12 rounded-xl bg-gray-50 border-gray-200 pr-9"
                        />
                        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 font-bold pointer-events-none">%</span>
                      </div>
                      <p className="text-[11px] text-gray-400">{hint}</p>
                    </div>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="rounded-[20px] border border-[#e7e5df] bg-white overflow-hidden border border-yellow-100">
            <CardHeader className="border-b border-gray-100 pb-4 bg-gray-50/50 flex flex-row items-center justify-between">
              <CardTitle className="text-lg flex items-center gap-2 text-gray-800 font-bold">
                <div className="w-8 h-8 rounded-lg bg-yellow-400 flex items-center justify-center text-black text-[10px] uppercase font-black">Zé</div>
                Configurações Zé Delivery
              </CardTitle>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Status:</span>
                <button 
                  onClick={() => {
                    const updated = { ...integrations, ze: { ...integrations.ze, active: !integrations.ze.active } };
                    setIntegrations(updated);
                    saveIntegrationSettings(updated);
                  }}
                  className={`px-3 py-1 rounded-full text-[10px] font-bold uppercase transition-all shadow-sm ${integrations.ze.active ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'}`}
                >
                  {integrations.ze.active ? 'Ativo' : 'Inativo'}
                </button>
              </div>
            </CardHeader>
            <CardContent className="p-4 sm:p-6">
              <div className="mb-6 p-4 rounded-xl bg-yellow-50 border border-yellow-200 flex items-center justify-between gap-4">
                <div className="flex-1">
                  <h4 className="text-sm font-bold text-yellow-900 mb-1">Acesso ao Zé Delivery</h4>
                  <p className="text-xs text-yellow-700 italic">O acesso à API é restrito a parceiros Ambev.</p>
                </div>
                <a 
                  href="https://parceiro.ze.delivery/" 
                  target="_blank" 
                  rel="noopener noreferrer"
                  className="px-4 py-2 bg-yellow-400 hover:bg-yellow-500 text-black text-xs font-black uppercase tracking-tighter rounded-lg transition-colors flex items-center gap-2 shadow-sm"
                >
                  <ExternalLink className="w-3 h-3" />
                  Portal do Parceiro
                </a>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-xs font-extrabold text-zinc-700">Client ID Zé Delivery</label>
                  <Input 
                    value={integrations.ze.clientId} 
                    onChange={e => {
                      const updated = { ...integrations, ze: { ...integrations.ze, clientId: e.target.value } };
                      setIntegrations(updated);
                      saveIntegrationSettings(updated);
                    }} 
                    placeholder="Seu Client ID"
                    className="h-12 rounded-xl bg-gray-50 border-gray-200"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-xs font-extrabold text-zinc-700">Client Secret Zé Delivery</label>
                  <Input 
                    type="password"
                    value={integrations.ze.clientSecret} 
                    onChange={e => {
                      const updated = { ...integrations, ze: { ...integrations.ze, clientSecret: e.target.value } };
                      setIntegrations(updated);
                      saveIntegrationSettings(updated);
                    }} 
                    placeholder="••••••••••••"
                    className="h-12 rounded-xl bg-gray-50 border-gray-200"
                  />
                </div>
              </div>
              <p className="mt-4 text-xs text-gray-400 italic">
                * O acesso à API do Zé Delivery é restrito. Entre em contato com parceiro_ze@ambev.com.br para solicitar.
              </p>
            </CardContent>
          </Card>

          <Card className="rounded-[20px] border border-[#e7e5df] bg-white overflow-hidden p-6 border border-gray-100">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-4">
                <div className={`w-12 h-12 rounded-2xl flex items-center justify-center transition-colors ${integrations.autoPolling ? 'bg-mr-red/10 text-mr-red' : 'bg-gray-100 text-gray-400'}`}>
                  <RefreshCcw className={`w-6 h-6 ${integrations.autoPolling ? 'animate-spin-slow' : ''}`} />
                </div>
                <div>
                  <h3 className="font-bold text-gray-900">Sincronização Automática</h3>
                  <p className="text-sm text-gray-500">Buscar novos pedidos automaticamente a cada 1 minuto.</p>
                </div>
              </div>
              <button 
                onClick={() => {
                  const updated = { ...integrations, autoPolling: !integrations.autoPolling };
                  setIntegrations(updated);
                  saveIntegrationSettings(updated);
                }}
                className={`relative inline-flex h-8 w-14 items-center rounded-full transition-colors focus:outline-none ${integrations.autoPolling ? 'bg-mr-red' : 'bg-gray-200'}`}
              >
                <span className={`inline-block h-6 w-6 transform rounded-full bg-white shadow-md transition-transform ${integrations.autoPolling ? 'translate-x-7' : 'translate-x-1'}`} />
              </button>
            </div>
          </Card>
        </div>
      )}

      {/* Sync Confirmation Modal */}
      <AnimatePresence>
        {showSyncModal && (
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
              className="bg-white rounded-3xl p-8 max-w-md w-full text-center shadow-2xl"
            >
              <div className="w-20 h-20 bg-blue-100 rounded-full flex items-center justify-center mx-auto mb-6">
                <Database className="w-10 h-10 text-blue-600" />
              </div>
              <h2 className="text-2xl font-bold text-gray-800 mb-2">Sincronizar Catálogo?</h2>
              <p className="text-gray-500 mb-6">
                Isso enviará todos os produtos e categorias iniciais para o banco de dados na nuvem.
              </p>
              <div className="flex gap-3">
                <Button 
                  variant="outline" 
                  className="flex-1 h-12 rounded-xl font-semibold border-gray-200 text-gray-600 hover:bg-gray-50"
                  onClick={() => setShowSyncModal(false)}
                  disabled={isSyncing}
                >
                  Cancelar
                </Button>
                <Button 
                  className="flex-1 h-12 rounded-xl font-semibold bg-blue-600 hover:bg-blue-700 text-white"
                  onClick={handleSyncData}
                  disabled={isSyncing}
                >
                  {isSyncing ? <Loader2 className="w-5 h-5 animate-spin mx-auto" /> : 'Sim, Sincronizar'}
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Sync Success Modal */}
      <AnimatePresence>
        {syncSuccess && (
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
                onClick={() => setSyncSuccess(false)}
                className="absolute top-4 right-4 text-gray-400 hover:text-gray-600 transition-colors"
              >
                <X className="w-6 h-6" />
              </button>
              <div className="w-24 h-24 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-6">
                <CheckCircle2 className="w-12 h-12 text-green-600" />
              </div>
              <h2 className="text-2xl font-bold text-gray-800 mb-2">Sincronizado!</h2>
              <p className="text-gray-500 mb-6">O catálogo completo foi carregado com sucesso.</p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Reset Confirmation Modal */}
      <AnimatePresence>
        {showResetModal && (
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
              className="bg-white rounded-3xl p-8 max-w-md w-full text-center shadow-2xl"
            >
              <div className="w-20 h-20 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-6">
                <AlertTriangle className="w-10 h-10 text-red-600" />
              </div>
              <h2 className="text-2xl font-bold text-gray-800 mb-2">Tem certeza absoluta?</h2>
              <p className="text-gray-500 mb-6">
                Isso apagará <strong>todas as vendas, caixa e pedidos</strong>. O sistema ficará como se não houvesse nenhum registro financeiro.
              </p>
              <div className="flex gap-3">
                <Button 
                  variant="outline" 
                  className="flex-1 h-12 rounded-xl font-semibold border-gray-200 text-gray-600 hover:bg-gray-50"
                  onClick={() => setShowResetModal(false)}
                >
                  Cancelar
                </Button>
                <Button 
                  className="flex-1 h-12 rounded-xl font-semibold bg-red-600 hover:bg-red-700 text-white"
                  onClick={handleResetData}
                >
                  Sim, Zerar Tudo
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Reset Success Modal */}
      <AnimatePresence>
        {resetSuccess && (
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
                onClick={() => setResetSuccess(false)}
                className="absolute top-4 right-4 text-gray-400 hover:text-gray-600 transition-colors"
              >
                <X className="w-6 h-6" />
              </button>
              <div className="w-24 h-24 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-6">
                <CheckCircle2 className="w-12 h-12 text-green-600" />
              </div>
              <h2 className="text-2xl font-bold text-gray-800 mb-2">Dados Zerados!</h2>
              <p className="text-gray-500 mb-6">O sistema foi limpo com sucesso.</p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Success Modal */}
      <AnimatePresence>
        {isSaved && (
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
                onClick={() => setIsSaved(false)}
                className="absolute top-4 right-4 text-gray-400 hover:text-gray-600 transition-colors"
              >
                <X className="w-6 h-6" />
              </button>
              <div className="w-24 h-24 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-6">
                <CheckCircle2 className="w-12 h-12 text-green-600" />
              </div>
              <h2 className="text-2xl font-bold text-gray-800 mb-2">Salvo com sucesso!</h2>
              <p className="text-gray-500 mb-6">As configurações da empresa foram atualizadas.</p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AdminAuthModal
        isOpen={pendingAuthAction !== null}
        onClose={() => {
          setPendingAuthAction(null);
          setIsDeletingAllProducts(false);
        }}
        onSuccess={async () => {
          if (!pendingAuthAction) return;

          if (pendingAuthAction.type === 'deleteCategory') {
            await deleteCategory(pendingAuthAction.id);
            setCategories(getCategories().sort((a, b) => a.name.localeCompare(b.name)));
            if (editingCategoryId === pendingAuthAction.id) handleCancelEditCategory();
          } else if (pendingAuthAction.type === 'deleteUnit') {
            await deleteUnit(pendingAuthAction.id);
            setUnits(getUnits());
            if (editingUnitId === pendingAuthAction.id) handleCancelEditUnit();
          } else if (pendingAuthAction.type === 'deleteUser') {
            await deleteUser(pendingAuthAction.id);
            setUsers(getUsers());
            if (editingUserId === pendingAuthAction.id) handleCancelEditUser();
          } else if (pendingAuthAction.type === 'deleteRole') {
            await deleteRole(pendingAuthAction.id);
            setRoles(getRoles());
            if (editingRoleId === pendingAuthAction.id) handleCancelEditRole();
          } else if (pendingAuthAction.type === 'deleteAllProducts') {
            setIsDeletingAllProducts(true);
            const success = await deleteAllProducts();
            if (success) toast.success('Todos os produtos foram excluídos com sucesso.');
            else toast.error('Não foi possível excluir todos os produtos. Tente novamente.');
            setIsDeletingAllProducts(false);
          } else if (pendingAuthAction.type === 'resetSystemData') {
            const ok = await clearTransactionData();
            if (ok) {
              setResetSuccess(true);
              setTimeout(() => setResetSuccess(false), 3000);
            } else {
              toast.error('Erro ao zerar dados. Verifique a conexão e tente novamente.');
            }
          }

          setPendingAuthAction(null);
        }}
        title="Autorização Gerencial"
        message="Para excluir ou zerar dados do sistema, informe a senha gerencial ou a senha de um administrador/gerente."
        actionLabel={
          pendingAuthAction?.type === 'deleteCategory' ? 'Excluir Categoria' :
          pendingAuthAction?.type === 'deleteUnit' ? 'Excluir Unidade' :
          pendingAuthAction?.type === 'deleteUser' ? 'Excluir Usuário' :
          pendingAuthAction?.type === 'deleteRole' ? 'Excluir Perfil' :
          pendingAuthAction?.type === 'deleteAllProducts' ? 'Excluir Todos os Produtos' :
          'Zerar Dados do Sistema'
        }
        actionDetails={
          pendingAuthAction?.type === 'deleteAllProducts' ? 'Exclusao total do catalogo de produtos.' :
          pendingAuthAction?.type === 'resetSystemData' ? 'Limpeza de vendas, caixa, pedidos e consumos.' :
          'Exclusao de cadastro em configuracoes.'
        }
        actionLocation="Configurações"
      />
    </div>
  );
}
