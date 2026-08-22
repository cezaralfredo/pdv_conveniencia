// Constantes globais do Geladão Sul — Fase 1 Grupo 0
// Sem lógica. Sem dependências. Apenas valores.

// ─── AUTENTICAÇÃO / SESSÃO ────────────────────────────────────────────────────
export const APP_HASH_PREFIX = 'geladaosul_v1_';
export const SESSION_COOKIE_NAME = 'geladao_sid';
export const SESSION_TTL_HOURS = 720; // 30 dias — sliding window via requireAuth

// ─── RATE LIMITING ────────────────────────────────────────────────────────────
export const MAX_LOGIN_ATTEMPTS = 5;
export const LOGIN_LOCK_MS = 5 * 60 * 1000; // 5 minutos

// ─── CACHE DE ROLES ───────────────────────────────────────────────────────────
export const ROLE_CACHE_TTL = 5 * 60 * 1000; // 5 minutos

// ─── CACHE DE SYNC ────────────────────────────────────────────────────────────
// padrão 5min; || trata string vazia como ausente
export const SYNC_CACHE_TTL_MS      = Number(process.env.SYNC_CACHE_TTL_MS || 300_000);
export const SYNC_FAST_CACHE_TTL_MS = 300_000; // 5min para sync/fast — checkouts atualizam o cache in-place

// ─── MODELOS ──────────────────────────────────────────────────────────────────
// Dados do fast sync — só esses invalidam o cache compartilhado de produtos/clientes/configs
export const FAST_SYNC_MODELS = new Set([
  'product', 'products', 'category', 'unit',
  'customer', 'companySettings', 'user', 'role',
]);

// Modelos com push direto via Socket — clientes atualizam estado local sem HTTP extra
export const SIMPLE_PUSH_MODELS = new Set(['product', 'customer', 'category', 'unit', 'user', 'role', 'companySettings']);

// Modelos com filtro por operador na leitura E que exigem auth.
// 'presale' (Pedidos) fica de fora de propósito: é fila compartilhada — todo
// operador precisa ver e gerenciar pedidos de qualquer colega ou de
// integrações (iFood/Zé), senão ninguém além de quem criou consegue
// confirmar/preparar/despachar. Confirmado pelo próprio comportamento do PUT
// (nunca restringe por operatorId) — a isolação no GET era uma inconsistência.
export const ISOLATED_MODELS = new Set(['sale', 'cashRegister', 'cashFlow']);

// Modelos financeiros que exigem sessão para gravar/excluir
export const FINANCIAL_MODELS = new Set(['sale', 'cashRegister', 'cashFlow', 'internalConsumption', 'presale', 'payable', 'receivable']);

// CRUD genérico — ordem importa para o forEach de rotas
export const models = ['category', 'unit', 'customer', 'presale', 'sale', 'cashRegister', 'cashFlow', 'internalConsumption', 'user', 'role', 'purchaseRecord', 'companySettings', 'integrations', 'managerAuthLog', 'productReturn', 'userSettings', 'payable', 'receivable', 'purchaseOrder'];

// ─── SELECT EXPLÍCITO DE CUSTOMER ────────────────────────────────────────────
// createdAt/updatedAt ausentes do tipo TS Customer e nunca lidos pelo frontend
export const CUSTOMER_SYNC_SELECT = {
  id: true, name: true, phone: true, address: true,
  credit: true, purchases: true, avatarUrl: true,
};

// ─── ASSETS ESTÁTICOS ─────────────────────────────────────────────────────────
// Assets com hash no nome (ex: POS-BGP0huFO.js) são imutáveis — cache de 1 ano no browser
export const HASHED_ASSET_RE = /-[A-Za-z0-9_-]{8,}\.(js|css|woff2?|ttf|eot|png|svg|ico|webp)$/;

// ─── SEED ─────────────────────────────────────────────────────────────────────
export const DEFAULT_ROLES = [
  { id: 'admin',         name: 'Administrador',  permissions: ['dashboard','pdv','produtos','clientes','pedidos','caixa','relatorios','consumo','vendas','configuracoes','editar_produto','taxas_cartao'] },
  { id: 'gerente',       name: 'Gerente',         permissions: ['dashboard','pdv','produtos','clientes','pedidos','caixa','relatorios','consumo','vendas','configuracoes','editar_produto','taxas_cartao'] },
  { id: 'vendedor',      name: 'Vendedor',        permissions: ['pdv','pedidos','clientes'] },
  { id: 'caixa_vendedor',name: 'Caixa Vendedor',  permissions: ['pdv','pedidos','clientes'] },
  { id: 'estoquista',    name: 'Estoquista',      permissions: ['dashboard','produtos','editar_produto'] },
];

export const DEFAULT_PKG = JSON.stringify([
  {id:'un',   label:'Unidade', qty:1,  editable:false},
  {id:'fardo',label:'Fardo',   qty:6,  editable:true},
  {id:'caixa',label:'Caixa',   qty:24, editable:true},
]);
