import { requireAuth, getAccessScope } from '../middleware/auth.js';
import { formatRecordWithItems } from '../utils/formatting.js';
import { CUSTOMER_SYNC_SELECT, SYNC_FAST_CACHE_TTL_MS } from '../utils/constants.js';
import { getCompressedLogo, clearCompressedLogoCache } from '../utils/logo.js';

// Cache em memória da logo — evita hit no DB a cada carregamento do sistema
let _logoCache = null; // { logoUrl: string|null, cachedAt: number }
const LOGO_CACHE_TTL_MS = 30 * 60 * 1000; // 30 min

export function clearLogoCache() {
  _logoCache = null;
  clearCompressedLogoCache();
}

export function registerSyncRoutes(app, { prisma, getSyncCache, setSyncCache }) {

  // --- SINCRONIZAÇÃO PRIORITÁRIA (PRODUTOS + CLIENTES + CONFIGURAÇÕES) ---
  // Cache compartilhado entre todos os usuários (dados globais) + registro aberto por usuário (query barata).
  app.get('/api/sync/fast', requireAuth, async (req, res) => {
    try {
      const scope = await getAccessScope(req);
      const light = req.query.light === '1' || req.query.light === 'true';

      // Dados compartilhados — iguais para todos os usuários, cache único
      // Modo light: retorna apenas o caixa aberto (evita payload grande em polling).
      let sharedData = null;
      if (!light) {
        sharedData = getSyncCache('fast_shared');
        if (!sharedData) {
          const [products, category, unit, customer, companySettings, user, role] = await Promise.all([
            prisma.product.findMany({ include: { category: { select: { name: true } }, unit: { select: { abbreviation: true } } }, orderBy: { name: 'asc' } }),
            prisma.category.findMany(),
            prisma.unit.findMany(),
            prisma.customer.findMany({ select: CUSTOMER_SYNC_SELECT }),
            // omit logoUrl: evita transferir ~2 MB do banco a cada rebuild do cache
            prisma.companySettings.findUnique({ where: { id: 'company' }, omit: { logoUrl: true, managerPassword: true } }),
            prisma.user.findMany({ select: { id: true, name: true, username: true, active: true, roleId: true } }),
            prisma.role.findMany(),
          ]);

          const formattedProducts = products.map(p => {
            const { imageUrl, ...productWithoutImage } = p;
            return {
              ...productWithoutImage,
              // Imagens hoje são URLs curtas (~16 KB no total) — vão direto no sync.
              // Base64 legado (pesado) continua fora e é carregado sob demanda.
              imageUrl: imageUrl && !imageUrl.startsWith('data:') ? imageUrl : undefined,
              category: p.category?.name || '',
              unit: p.unit?.abbreviation || '',
              purchaseHistory: [],
              promoPrice: p.promoPrice || 0,
              promoActive: !!p.promoActive,
              superPromo: !!p.superPromo,
            };
          });

          // Strip logoUrl (base64 ~2 MB) — servido via /api/company/logo com cache de 1h
          const { logoUrl: _csLogo, ...settingsForSync } = companySettings || {};

          sharedData = {
            products: formattedProducts,
            category,
            unit,
            customer,
            companySettings: companySettings ? [settingsForSync] : [],
            user,
            role,
          };
          setSyncCache('fast_shared', sharedData, SYNC_FAST_CACHE_TTL_MS);
        }
      }

      // Caixa aberto: dado por usuário — query pequena, indexada por status + operatorId
      const registerWhere = scope.canViewAll
        ? { status: 'open' }
        : { status: 'open', OR: [{ operatorId: scope.userId }, { operatorId: null }] };
      const cashRegister = await prisma.cashRegister.findMany({ where: registerWhere });

      res.json(sharedData ? { ...sharedData, cashRegister } : { cashRegister });
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

  // Logo da empresa — público (logo já exposta no /api/public/catalog sem auth)
  // Cache no Cloudflare (public) + cache em memória no Node.js para evitar hit no DB
  app.get('/api/company/logo', async (req, res) => {
    // Remove headers anti-cache do middleware global para que o Cloudflare possa cachear
    res.removeHeader('Surrogate-Control');
    res.removeHeader('Pragma');
    res.removeHeader('Expires');
    try {
      if (_logoCache && Date.now() - _logoCache.cachedAt < LOGO_CACHE_TTL_MS) {
        res.setHeader('Cache-Control', 'public, max-age=3600');
        return res.json({ logoUrl: _logoCache.logoUrl });
      }
      const s = await prisma.companySettings.findUnique({
        where: { id: 'company' },
        select: { logoUrl: true },
      });
      // Compressão em runtime (~2 MB → ~40 KB WebP) — o valor no banco permanece intacto
      const logoUrl = await getCompressedLogo(s?.logoUrl ?? null);
      _logoCache = { logoUrl, cachedAt: Date.now() };
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.json({ logoUrl: _logoCache.logoUrl });
    } catch (err) {
      res.status(500).json({ error: 'Erro ao buscar logo.' });
    }
  });

  // --- ROTA MESTRA DE SINCRONIZAÇÃO (BUSCA TUDO DE UMA VEZ) ---
  app.get('/api/sync/all', requireAuth, async (req, res) => {
    try {
      const scope = await getAccessScope(req);
      const cacheKey = scope.canViewAll ? 'admin' : `op_${scope.userId}`;

      // Serve do cache se disponível — evita consulta demorada ao banco
      const cached = getSyncCache(cacheKey);
      if (cached) {
        return res.json(cached);
      }

      // Filtros por operador para dados sensíveis
      // Admin/Gerente: canViewAll=true → sem filtro
      // Operador comum: vê apenas seus próprios registros
      // Registros sem operatorId (dados legados ou de integrações externas) são visíveis a todos
      const saleWhere = scope.canViewAll ? {} : {
        OR: [{ operatorId: scope.userId }, { operatorId: null }],
      };
      // Pedidos (presale) não são filtrados por operador — fila compartilhada,
      // ver comentário em ISOLATED_MODELS (server/utils/constants.js).
      const registerWhere = scope.canViewAll ? {} : {
        OR: [{ operatorId: scope.userId }, { operatorId: null }],
      };
      const cashFlowWhere = scope.canViewAll ? {} : {
        OR: [{ operatorId: scope.userId }, { operatorId: null }],
      };

      // Limite de data para dados históricos — últimos 90 dias no sync inicial
      const since90 = new Date(Date.now() - 90 * 24 * 3600 * 1000);

      const [
        products,
        category,
        unit,
        customer,
        presale,
        sale,
        cashRegister,
        cashFlow,
        internalConsumption,
        user,
        role,
        companySettings,
        managerAuthLog,
        returns
      ] = await Promise.all([
        // purchaseHistory removido do sync inicial — carregado sob demanda em /api/products
        prisma.product.findMany({
          include: { category: { select: { name: true } }, unit: { select: { abbreviation: true } } },
          orderBy: { name: 'asc' }
        }),
        prisma.category.findMany(),
        prisma.unit.findMany(),
        prisma.customer.findMany({ select: CUSTOMER_SYNC_SELECT }),
        // Presales: apenas status ativos — completados/cancelados não retornam para o frontend
        prisma.presale.findMany({
          where: { status: { in: ['pending','confirming','preparing','dispatched','awaiting_confirmation'] } },
          include: { items: true }
        }),
        // Sales: últimos 90 dias
        prisma.sale.findMany({
          where: { ...saleWhere, date: { gte: since90 } },
          include: { items: true },
          orderBy: { date: 'desc' }
        }),
        prisma.cashRegister.findMany({ where: { ...registerWhere, openedAt: { gte: since90 } }, orderBy: { openedAt: 'desc' } }),
        prisma.cashFlow.findMany({ where: { ...cashFlowWhere, date: { gte: since90 } }, orderBy: { date: 'desc' } }),
        prisma.internalConsumption.findMany({ where: { date: { gte: since90 } }, include: { items: true }, orderBy: { date: 'desc' } }),
        // omit password: o hash nunca vai pro navegador (nem pro admin)
        scope.canViewAll
          ? prisma.user.findMany({ include: { settings: true }, omit: { password: true } })
          : prisma.user.findMany({ where: { id: scope.userId }, include: { settings: true }, omit: { password: true } }),
        prisma.role.findMany(),
        // omit logoUrl: evita transferir ~2 MB do banco a cada rebuild do cache
        prisma.companySettings.findUnique({ where: { id: 'company' }, omit: { logoUrl: true, managerPassword: true } }),
        // Logs: reduzido de 500 para 100
        scope.canViewAll
          ? prisma.managerAuthLog.findMany({ orderBy: { createdAt: 'desc' }, take: 100 })
          : Promise.resolve([]),
        // Devoluções: últimos 90 dias, máx 500 registros
        prisma.productReturn.findMany({
          where: { date: { gte: since90 } },
          include: { returnItems: true, exchangeItems: true },
          orderBy: { date: 'desc' },
          take: 500,
        })
      ]);

      // Imagens (URLs curtas, ~16 KB no total) vão direto no sync; base64 legado fica fora
      const formattedProducts = products.map(p => {
        const { imageUrl, ...productWithoutImage } = p;
        return {
          ...productWithoutImage,
          imageUrl: imageUrl && !imageUrl.startsWith('data:') ? imageUrl : undefined,
          category: p.category?.name || '',
          unit: p.unit?.abbreviation || '',
          purchaseHistory: [], // carregado sob demanda em /api/products/:id
          promoPrice: p.promoPrice || 0,
          promoActive: !!p.promoActive,
          superPromo: !!p.superPromo,
        };
      });

      // Strip logoUrl (base64 ~2 MB) — servido via /api/company/logo com cache de 1h
      const { logoUrl: _csLogoAll, ...companySettingsLean } = companySettings || {};

      const payload = {
        products: formattedProducts,
        category,
        unit,
        customer,
        presale: presale.map(r => formatRecordWithItems(r, { stripImageUrl: true })),
        sale: sale.map(r => formatRecordWithItems(r, { stripImageUrl: true })),
        cashRegister,
        cashFlow,
        internalConsumption: internalConsumption.map(formatRecordWithItems),
        user,
        role,
        companySettings: companySettings ? [companySettingsLean] : [],
        managerAuthLog,
        returns
      };
      setSyncCache(cacheKey, payload);
      res.json(payload);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  });

}
