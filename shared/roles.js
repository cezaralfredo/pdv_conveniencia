// @ts-check
// Perfis e permissões: a mesma regra no site (o que aparece) e no servidor
// (o que é permitido).

/** @typedef {{ id: string, label: string }} PermissionInfo */

/** Todas as permissões que um perfil pode ter, com o nome mostrado na tela de perfis. */
export const PERMISSIONS = /** @type {const} */ ([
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
  { id: 'pedido_compra', label: 'Pedido de Compra' },
  { id: 'vales', label: 'Vales' },
]);

/** Perfis criados na primeira vez que o sistema sobe. */
export const DEFAULT_ROLES = [
  { id: 'admin',          name: 'Administrador',  permissions: ['dashboard', 'pdv', 'produtos', 'clientes', 'pedidos', 'caixa', 'relatorios', 'consumo', 'vendas', 'configuracoes', 'editar_produto', 'taxas_cartao'] },
  { id: 'gerente',        name: 'Gerente',        permissions: ['dashboard', 'pdv', 'produtos', 'clientes', 'pedidos', 'caixa', 'relatorios', 'consumo', 'vendas', 'configuracoes', 'editar_produto', 'taxas_cartao'] },
  { id: 'vendedor',       name: 'Vendedor',       permissions: ['pdv', 'pedidos', 'clientes'] },
  { id: 'caixa_vendedor', name: 'Caixa Vendedor', permissions: ['pdv', 'pedidos', 'clientes'] },
  { id: 'estoquista',     name: 'Estoquista',     permissions: ['dashboard', 'produtos', 'editar_produto'] },
];

/**
 * Administrador ou gerente: pelo id do perfil ou pelo nome (perfis criados na
 * tela com "Gerente"/"Admin" no nome). Tem todas as permissões e autoriza
 * operações sensíveis.
 * @param {{ id?: string|null, name?: string|null } | null | undefined} role
 */
export const isManagerialRole = (role) => {
  const id = String(role?.id || '').toLowerCase();
  const name = String(role?.name || '').toLowerCase();
  return id === 'admin' || id === 'gerente' || name.includes('admin') || name.includes('gerente');
};

/**
 * @param {{ id?: string|null, name?: string|null, permissions?: readonly string[]|null } | null | undefined} role
 * @param {string} permission
 */
export const roleHasPermission = (role, permission) =>
  isManagerialRole(role) || !!role?.permissions?.includes(permission);
