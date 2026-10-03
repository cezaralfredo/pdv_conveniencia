import {
  LayoutDashboard,
  ShoppingCart, ShoppingBag, Receipt, Users, Monitor,
  Package, Truck, Layers, ClipboardList,
  Wallet, TrendingDown, TrendingUp, Activity, Coffee, HandCoins,
  FileText, BarChart2,
  CreditCard, Settings as SettingsIcon, Shield,
  Globe, Store, Server, ClipboardPlus, QrCode,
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
      { id: 'inicio', label: 'Início', path: '/painel', icon: LayoutDashboard, permission: 'dashboard' },
    ],
  },
  {
    id: 'vendas',
    label: 'Vendas',
    collapsible: false,
    items: [
      { id: 'pdv',      label: 'PDV',      path: '/painel/pdv',      icon: ShoppingCart, permission: 'pdv'     },
      { id: 'pdv2',     label: 'PDV 2',    path: '/painel/pdv2',     icon: Monitor,      permission: 'pdv'     },
      { id: 'pedidos',  label: 'Pedidos',  path: '/painel/pedidos',  icon: ShoppingBag,  permission: 'pedidos' },
      { id: 'vendas',   label: 'Vendas',   path: '/painel/vendas',   icon: Receipt,      permission: 'vendas'  },
      { id: 'clientes', label: 'Clientes', path: '/painel/clientes', icon: Users,        permission: 'clientes'},
    ],
  },
  {
    id: 'produtos',
    label: 'Produtos',
    collapsible: false,
    items: [
      { id: 'produtos',        label: 'Produtos',          path: '/painel/produtos',        icon: Package,       permission: 'produtos' },
      { id: 'recebimento',     label: 'Recebimento',       path: '/painel/recebimento',     icon: Truck,         permission: 'produtos' },
      { id: 'estoque',         label: 'Estoque',           path: '/painel/estoque',         icon: Layers,        permission: 'produtos' },
      { id: 'estoque-extrato', label: 'Extrato de Estoque', path: '/painel/estoque/extrato', icon: ClipboardList, permission: 'produtos' },
      { id: 'pedido-compra', label: 'Pedido de Compra', path: '/painel/pedido-compra', icon: ClipboardPlus, permission: 'pedido_compra' },
    ],
  },
  {
    id: 'financeiro',
    label: 'Financeiro',
    collapsible: false,
    items: [
      { id: 'caixa',          label: 'Caixa',            path: '/painel/caixa',          icon: Wallet,       permission: 'caixa'   },
      { id: 'contas-pagar',   label: 'Contas a Pagar',   path: '/painel/contas-pagar',   icon: TrendingDown, permission: 'caixa'   },
      { id: 'contas-receber', label: 'Contas a Receber', path: '/painel/contas-receber', icon: TrendingUp,   permission: 'caixa'   },
      { id: 'recebimentos-pix', label: 'Pix Recebidos',  path: '/painel/recebimentos-pix', icon: QrCode,     permission: 'caixa'   },
      { id: 'fluxo-caixa',    label: 'Fluxo de Caixa',  path: '/painel/fluxo-caixa',    icon: Activity,     permission: 'caixa'   },
      { id: 'vales',          label: 'Vales',            path: '/painel/vales',          icon: HandCoins,    permission: 'vales'   },
      { id: 'consumo',        label: 'Consumo',          path: '/painel/consumo',        icon: Coffee,       permission: 'consumo' },
    ],
  },
  {
    id: 'relatorios',
    label: 'Relatórios',
    collapsible: false,
    items: [
      { id: 'relatorios', label: 'Relatórios', path: '/painel/relatorios', icon: FileText,  permission: 'relatorios' },
      { id: 'dashboards', label: 'Dashboards', path: '/painel/dashboards', icon: BarChart2, permission: 'dashboard', comingSoon: true },
    ],
  },
  {
    id: 'configuracoes',
    label: 'Configurações',
    collapsible: false,
    items: [
      { id: 'taxas-cartao',   label: 'Taxas de Cartão',       path: '/painel/taxas-cartao',  icon: CreditCard,   permission: 'taxas_cartao'  },
      { id: 'configuracoes',  label: 'Configurações',         path: '/painel/configuracoes', icon: SettingsIcon, permission: 'configuracoes' },
      { id: 'usuarios',       label: 'Usuários e Permissões', path: '/painel/autorizacoes',  icon: Shield,       permission: 'configuracoes' },
    ],
  },
  {
    id: 'outros',
    label: 'Outros',
    collapsible: false,
    items: [
      { id: 'catalogo', label: 'Catálogo', path: '/catalogo', icon: Globe,  permission: 'dashboard',     external: true },
      { id: 'atacado',  label: 'Atacado',  path: '/atacado',  icon: Store,  permission: 'dashboard',     external: true },
      { id: 'sistema',  label: 'Sistema',  path: '/painel/sistema',  icon: Server, permission: 'configuracoes', comingSoon: true },
    ],
  },
];
