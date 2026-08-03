import {
  LayoutDashboard,
  ShoppingCart, ShoppingBag, Receipt, Users,
  Package, Truck, Layers, ClipboardList,
  Wallet, TrendingDown, TrendingUp, Activity, Coffee,
  FileText, BarChart2,
  CreditCard, Settings as SettingsIcon, Shield,
  Globe, Store, Server, Megaphone, ScanBarcode,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Permission } from '@/store/data';

export type NavItem = {
  id: string;
  label: string;
  path: string;
  icon: LucideIcon;
  permission: Permission;
  external?: boolean;
  comingSoon?: boolean;
};

export type NavGroup = {
  id: string;
  label: string;
  items: NavItem[];
  /** false = seção sempre expandida, sem seta de recolher (default: true) */
  collapsible?: boolean;
};

export const SIDEBAR_GROUPS: NavGroup[] = [
  {
    id: 'principal',
    label: 'Principal',
    collapsible: false,
    items: [
      { id: 'inicio', label: 'Início', path: '/', icon: LayoutDashboard, permission: 'dashboard' },
    ],
  },
  {
    id: 'vendas',
    label: 'Vendas',
    collapsible: false,
    items: [
      { id: 'pdv',      label: 'PDV',      path: '/pdv',      icon: ShoppingCart, permission: 'pdv'     },
      { id: 'pdv2',     label: 'PDV 2',    path: '/pdv2',     icon: ScanBarcode,  permission: 'pdv'     },
      { id: 'pedidos',  label: 'Pedidos',  path: '/pedidos',  icon: ShoppingBag,  permission: 'pedidos' },
      { id: 'vendas',   label: 'Vendas',   path: '/vendas',   icon: Receipt,      permission: 'vendas'  },
      { id: 'clientes', label: 'Clientes', path: '/clientes', icon: Users,        permission: 'clientes'},
    ],
  },
  {
    id: 'produtos',
    label: 'Produtos',
    collapsible: false,
    items: [
      { id: 'produtos',        label: 'Produtos',          path: '/produtos',        icon: Package,       permission: 'produtos' },
      { id: 'recebimento',     label: 'Recebimento',       path: '/recebimento',     icon: Truck,         permission: 'produtos' },
      { id: 'estoque',         label: 'Estoque',           path: '/estoque',         icon: Layers,        permission: 'produtos' },
      { id: 'estoque-extrato', label: 'Extrato de Estoque', path: '/estoque/extrato', icon: ClipboardList, permission: 'produtos' },
    ],
  },
  {
    id: 'financeiro',
    label: 'Financeiro',
    collapsible: false,
    items: [
      { id: 'caixa',          label: 'Caixa',            path: '/caixa',          icon: Wallet,       permission: 'caixa'   },
      { id: 'contas-pagar',   label: 'Contas a Pagar',   path: '/contas-pagar',   icon: TrendingDown, permission: 'caixa'   },
      { id: 'contas-receber', label: 'Contas a Receber', path: '/contas-receber', icon: TrendingUp,   permission: 'caixa'   },
      { id: 'fluxo-caixa',    label: 'Fluxo de Caixa',  path: '/fluxo-caixa',    icon: Activity,     permission: 'caixa'   },
      { id: 'consumo',        label: 'Consumo',          path: '/consumo',        icon: Coffee,       permission: 'consumo' },
    ],
  },
  {
    id: 'relatorios',
    label: 'Relatórios',
    collapsible: false,
    items: [
      { id: 'relatorios', label: 'Relatórios', path: '/relatorios', icon: FileText,  permission: 'relatorios' },
      { id: 'dashboards', label: 'Dashboards', path: '/dashboards', icon: BarChart2, permission: 'dashboard', comingSoon: true },
    ],
  },
  {
    id: 'configuracoes',
    label: 'Configurações',
    collapsible: false,
    items: [
      { id: 'taxas-cartao',   label: 'Taxas de Cartão',       path: '/taxas-cartao',  icon: CreditCard,   permission: 'taxas_cartao'  },
      { id: 'configuracoes',  label: 'Configurações',         path: '/configuracoes', icon: SettingsIcon, permission: 'configuracoes' },
      { id: 'usuarios',       label: 'Usuários e Permissões', path: '/autorizacoes',  icon: Shield,       permission: 'configuracoes' },
    ],
  },
  {
    id: 'outros',
    label: 'Outros',
    collapsible: false,
    items: [
      { id: 'flyer-promocoes', label: 'Flyer Promoções', path: '/flyer-promocoes', icon: Megaphone, permission: 'produtos' },
      { id: 'catalogo', label: 'Catálogo', path: '/catalogo', icon: Globe,  permission: 'dashboard',     external: true },
      { id: 'atacado',  label: 'Atacado',  path: '/atacado',  icon: Store,  permission: 'dashboard',     external: true },
      { id: 'sistema',  label: 'Sistema',  path: '/sistema',  icon: Server, permission: 'configuracoes', comingSoon: true },
    ],
  },
];
