import { requireAuth, requirePermission, getAccessScope, invalidateRoleCache } from '../middleware/auth.js';
import { auditLog } from '../services/audit.js';
import { safeParseFloat } from '../utils/parsing.js';
import { formatRecordWithItems, isOpenRegisterConflict, sanitizePresaleItem, withoutSettingsSecrets, withoutUserSecrets } from '../utils/formatting.js';
import { reportCashierPerfDebug } from '../utils/debug.js';
import { resolveSaleEditAuthorization } from '../services/priceAuth.js';
import { prepareOverrideTokens, collectOverrideTokens } from '../services/overrideAuth.js';
import { hashPassword, looksHashed } from '../utils/crypto.js';
import { purgeCatalog } from '../utils/cloudflare.js';
import {
  models,
  ISOLATED_MODELS,
  SIMPLE_PUSH_MODELS,
} from '../utils/constants.js';

const CONFIG_MODELS = new Set(['user', 'role', 'companySettings', 'integrations', 'userSettings']);

const denyImmutableWrite = (req, res) =>
  res.status(403).json({ error: 'O log de autorizações é imutável e só é gravado pelo servidor.' });

export function registerCrudRoutes(app, { prisma, io, emitPush }) {

// --- HISTÓRICO DE UM CLIENTE ---
// A listagem geral de vendas traz no máximo 90 dias (padrão 30). Para a tela
// do cliente, busca TODAS as vendas dele: as vinculadas ao cadastro e, como
// reserva, vendas sem vínculo gravadas só com o nome exato do cliente.
// Junto, as contas a receber dele ainda pendentes.
app.get('/api/customer-history/:id', requireAuth, requirePermission('clientes'), async (req, res) => {
  try {
    const customer = await prisma.customer.findUnique({ where: { id: req.params.id } });
    if (!customer) return res.status(404).json({ error: 'Cliente não encontrado.' });

    const name = String(customer.name || '').trim();
    const sameCustomer = [{ customerId: customer.id }];
    if (name) sameCustomer.push({ customerId: null, customerName: { equals: name, mode: 'insensitive' } });

    let salesWhere = { OR: sameCustomer };
    const scope = await getAccessScope(req);
    if (!scope.canViewAll) {
      // Mesmo isolamento da listagem de vendas: operador vê só as próprias.
      salesWhere = { AND: [salesWhere, { OR: [{ operatorId: scope.userId }, { operatorId: null }] }] };
    }

    const [sales, receivables] = await Promise.all([
      prisma.sale.findMany({
        where: salesWhere,
        include: { items: true },
        orderBy: { date: 'desc' },
        take: 1000,
      }),
      prisma.receivable.findMany({
        where: { status: 'pending', OR: sameCustomer },
        orderBy: { dueDate: 'asc' },
      }),
    ]);

    res.json({ sales: sales.map(formatRecordWithItems), receivables });
  } catch (error) {
    console.error('Erro ao buscar histórico do cliente:', error);
    res.status(500).json({ error: 'Não foi possível carregar o histórico do cliente.' });
  }
});

// --- GENERIC CRUD FOR OTHER MODELS ---
// Todo este loop exige sessão válida em GET/POST sync/PUT/DELETE — o catálogo
// público usa rotas dedicadas e explicitamente públicas em public.routes.js,
// nunca este CRUD genérico. Correção de uma falha crítica: antes, GET e
// POST /sync só exigiam auth para uma lista específica de modelos
// (ISOLATED_MODELS/FINANCIAL_MODELS), deixando user/role/customer/
// companySettings e outros com leitura E escrita em massa sem login —
// POST /api/user/sync com corpo [] apagava todos os usuários, por exemplo.
models.forEach(modelName => {
  // Escrita (sync/PUT/DELETE) em usuários, cargos, configurações e integrações
  // exige 'configuracoes' no servidor — antes bastava estar logado: um
  // vendedor podia se dar roleId 'admin' via PUT /api/user/:id, trocar a
  // senha de outro usuário ou apagar todos os cargos via POST /api/role/sync
  // (que espelha e apaga o que não vier). O log de autorizações é gravado só
  // pelo próprio servidor (managerAuth.routes.js) — nunca editável/apagável
  // pela API. `integrations` guarda chaves secretas (iFood/Zé) e não é lido
  // pelo frontend: leitura também restrita.
  const writeGuards = CONFIG_MODELS.has(modelName)
    ? [requirePermission('configuracoes')]
    : modelName === 'managerAuthLog' ? [denyImmutableWrite] : [];
  const readGuards = modelName === 'integrations' ? [requirePermission('configuracoes')] : [];

  // Get All — modelos isolados aplicam filtro adicional por operador (ver abaixo)
  app.get(`/api/${modelName}`, requireAuth, ...readGuards, async (req, res) => {
    try {
      const shouldReportPerf =
        modelName === 'cashFlow' || modelName === 'cashRegister' || modelName === 'internalConsumption';
      const perfStartedAt = performance.now();
      const include = {};
      if (modelName === 'sale' || modelName === 'presale' || modelName === 'internalConsumption' || modelName === 'purchaseOrder') {
        include.items = true;
      }
      if (modelName === 'cashRegister') {
        include.flows = true;
      }
      if (modelName === 'productReturn') {
        include.returnItems = true;
        include.exchangeItems = true;
      }

      // Filtro por operador para modelos isolados
      let where = {};
      if (ISOLATED_MODELS.has(modelName)) {
        const scope = await getAccessScope(req);
        if (!scope.canViewAll) {
          // Sprint 3B: filtra por operatorId (definitivo) em todos os modelos isolados
          where = { OR: [{ operatorId: scope.userId }, { operatorId: null }] };
        }
        // Admin pode filtrar por operador específico via query string
        if (scope.canViewAll && req.query.operatorId) {
          where = { operatorId: req.query.operatorId };
        }
      }

      // Modelos históricos crescem sem parar — limita a 90 dias para não trazer anos de dados.
      // Dados mais antigos nunca são apagados; o filtro é só de consulta (seguro).
      // Para `sale`: aceita ?days=N (máx 90, mín 1); padrão 30 dias (reduz payload ~3×).
      const since90 = new Date();
      since90.setDate(since90.getDate() - 90);
      const saleDaysParam = modelName === 'sale'
        ? Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), 90)
        : 90;
      const sinceForSale = new Date();
      sinceForSale.setDate(sinceForSale.getDate() - saleDaysParam);

      if (modelName === 'sale') {
        where = { ...where, date: { gte: sinceForSale } };
      } else if (modelName === 'internalConsumption' || modelName === 'productReturn') {
        // Spread simples: Prisma faz AND implícito com o filtro de operador já em `where`
        where = { ...where, date: { gte: since90 } };
      } else if (modelName === 'cashFlow') {
        where = { ...where, date: { gte: since90 } };
      } else if (modelName === 'cashRegister') {
        where = { ...where, openedAt: { gte: since90 } };
      } else if (modelName === 'presale') {
        // Presales: apenas status ativos — completados/cancelados não retornam para o frontend
        const activeStatus = { status: { in: ['pending', 'confirming', 'preparing', 'dispatched', 'awaiting_confirmation'] } };
        where = Object.keys(where).length ? { AND: [where, activeStatus] } : activeStatus;
      }

      // Ordenação por data decrescente para modelos históricos
      const DATE_ORDERED_MODELS = new Set(['cashFlow', 'sale', 'cashRegister', 'internalConsumption', 'productReturn', 'purchaseOrder']);
      const orderBy = DATE_ORDERED_MODELS.has(modelName)
        ? { [modelName === 'cashRegister' ? 'openedAt' : 'date']: 'desc' }
        : undefined;

      const queryStartedAt = performance.now();
      const data = await prisma[modelName].findMany({
        where: Object.keys(where).length ? where : undefined,
        include: Object.keys(include).length ? include : undefined,
        // Nunca devolver o hash de senha na listagem de usuários
        omit: modelName === 'user' ? { password: true } : undefined,
        orderBy,
      });
      const queryFinishedAt = performance.now();

      // Mapeamento extra para compatibilidade com o frontend
      let formattedData = data;
      if (modelName === 'sale' || modelName === 'presale' || modelName === 'internalConsumption' || modelName === 'purchaseOrder') {
        formattedData = data.map(formatRecordWithItems);
      }

      if (shouldReportPerf) {
        const recordsCount = Array.isArray(formattedData) ? formattedData.length : 0;
        const nestedCount = modelName === 'cashRegister'
          ? (Array.isArray(formattedData) ? formattedData.reduce((acc, r) => acc + (Array.isArray(r.flows) ? r.flows.length : 0), 0) : 0)
          : modelName === 'internalConsumption'
            ? (Array.isArray(formattedData) ? formattedData.reduce((acc, r) => acc + (Array.isArray(r.items) ? r.items.length : 0), 0) : 0)
            : 0;
        void reportCashierPerfDebug('A', 'cashier model list fetched', {
          modelName,
          recordsCount,
          nestedCount,
          includeFlows: modelName === 'cashRegister',
          includeItems: modelName === 'internalConsumption',
          queryMs: Math.round(queryFinishedAt - queryStartedAt),
          handlerMsSoFar: Math.round(queryFinishedAt - perfStartedAt),
        });
      }

      if (
        modelName === 'cashFlow' ||
        modelName === 'cashRegister' ||
        modelName === 'sale' ||
        modelName === 'presale' ||
        modelName === 'internalConsumption'
      ) {
        res.setHeader('Server-Timing', `${modelName};dur=${Math.round(queryFinishedAt - queryStartedAt)}`);
      }

      res.json(formattedData);

      if (shouldReportPerf) {
        void reportCashierPerfDebug('B', 'cashier model list responded', {
          modelName,
          handlerTotalMs: Math.round(performance.now() - perfStartedAt),
        });
      }
    } catch (error) { res.status(500).json({ error: error.message }); }
  });

  // Sync / Upsert All

  // Sync / Upsert All
  app.post(`/api/${modelName}/sync`, requireAuth, ...writeGuards, async (req, res) => {
    try {
      // presale é append-only igual a sale: pedidos só são removidos por cancelamento explícito (PUT status=cancelled),
      // nunca pelo sync. Isso evita apagar pedidos quando o estado do frontend está incompleto.
      const historyModels = ['sale', 'cashRegister', 'cashFlow', 'internalConsumption', 'purchaseRecord', 'presale', 'purchaseOrder'];
      const items = Array.isArray(req.body) ? req.body : [req.body];
      const itemIds = items.filter(item => item && item.id).map(item => item.id.toString());

      // Mirroring strategy: delete records not in the current sync payload
      // EXCEPTION: historyModels are append/upsert only — no deleteMany during bulk sync.
      if (!historyModels.includes(modelName)) {
        if (itemIds.length > 0) {
          await prisma[modelName].deleteMany({ where: { id: { notIn: itemIds } } });
        } else if (Array.isArray(req.body)) {
          await prisma[modelName].deleteMany({});
        }
      }

      for (const item of items) {
        if (!item.id && modelName !== 'companySettings') continue;
        let id = item.id ? item.id.toString() : 'company';

        // Livro-caixa imutável também pelo sync: o navegador reenvia a lista
        // inteira de lançamentos a cada novo — um lançamento que já existe
        // NUNCA é regravado (antes, um terminal com dado velho "desanulava"
        // um estorno feito em outro terminal, e dava pra alterar valores
        // antigos pela API). Saída nova só pela rota com aprovação
        // (/api/cashFlow/manual) ou por admin/gerente.
        if (modelName === 'cashFlow') {
          if (await prisma.cashFlow.findUnique({ where: { id }, select: { id: true } })) continue;
          if (item.type === 'out' && !(await getAccessScope(req)).canViewAll) {
            auditLog({
              userId: req.sessionData?.userId, username: req.sessionData?.username,
              action: 'CASHFLOW_OUT_BLOCKED', entityType: 'cashFlow', entityId: id,
              meta: { amount: item.amount, description: item.description, via: 'sync' }, ip: req.ip,
            });
            continue;
          }
        }

        // Sprint 1 da auditoria do PDV — Correção 3 (extensão pro sync em
        // lote): sobreposições (desconto/preço manual) aplicadas com sucesso
        // nesta venda — só viram AuditLog depois que o upsert/sub-itens
        // desta iteração forem persistidos com sucesso.
        let saleSyncOverrides = [];

        // Separa itens aninhados (SaleItem, PresaleItem, etc.)
        const { items: subItems, flows, ...cleanItem } = item;

        // Converte campos de data de string para Date
        if (cleanItem.date) cleanItem.date = new Date(cleanItem.date);
        if (cleanItem.openedAt) cleanItem.openedAt = new Date(cleanItem.openedAt);
        if (cleanItem.closedAt) cleanItem.closedAt = new Date(cleanItem.closedAt);
        if (cleanItem.createdAt) cleanItem.createdAt = new Date(cleanItem.createdAt);
        if (cleanItem.updatedAt) cleanItem.updatedAt = new Date(cleanItem.updatedAt);
        if (cleanItem.dueDate) cleanItem.dueDate = new Date(cleanItem.dueDate);
        if (cleanItem.paidAt) cleanItem.paidAt = new Date(cleanItem.paidAt);
        if (cleanItem.receivedAt) cleanItem.receivedAt = new Date(cleanItem.receivedAt);

        // --- INICIO SANITIZAÇÃO DE DADOS ---
        delete cleanItem._count; // Usado pelo Prisma em selects, nunca no insert/update

        if (modelName === 'category') {
          delete cleanItem.active;
          // Evita erro de conflito de Unique Key se o frontend gerar um ID novo para um nome existente
          if (cleanItem.name) {
            const existingCat = await prisma.category.findUnique({ where: { name: cleanItem.name } });
            if (existingCat) {
              // Se já existe, usa o ID existente para o upsert
              id = existingCat.id;
            }
          }
        }
        else if (modelName === 'customer') {
          delete cleanItem.history;
          delete cleanItem.active;
          delete cleanItem.status;
        }
        else if (modelName === 'unit') {
          delete cleanItem.active;
        }
        else if (modelName === 'user') {
          delete cleanItem.role;
          delete cleanItem.status;
          delete cleanItem.lastLogin;
          // Nunca grava senha em texto puro — o cliente nunca recebe o hash de
          // volta (omit no GET /api/user), então qualquer `password` que chega
          // aqui é sempre um valor novo digitado por um humano, nunca um hash
          // ecoado de volta.
          if (cleanItem.password) cleanItem.password = hashPassword(cleanItem.password);
          // Invalida cache de role se o usuário for atualizado
          invalidateRoleCache(id);
        }
        else if (modelName === 'role') {
          if (cleanItem.name) {
            const existingRole = await prisma.role.findUnique({ where: { name: cleanItem.name } });
            if (existingRole) id = existingRole.id;
          }
        }
        else if (modelName === 'cashRegister') {
          delete cleanItem.netTotal;          // receipt calculation only, not in schema
          delete cleanItem.totalPagarDepois;  // not in schema, stored inside closingSnapshot
          delete cleanItem.closedBy;          // not in schema, stored inside closingSnapshot
          // Segurança: operador comum não pode atribuir caixa a outro usuário
          // O req.sessionData está disponível aqui via closure do middleware requireAuth
          if (req.sessionData?.userId) {
            const existingReg = await prisma.cashRegister.findUnique({
              where: { id },
              select: { operatorId: true, status: true },
            }).catch(() => null);
            const isNewRecord = !existingReg;
            const scopeForReg = await getAccessScope(req);
            if (!scopeForReg.canViewAll) {
              // Operador comum: força operatorId = próprio ID
              cleanItem.operatorId = scopeForReg.userId;
              if (!cleanItem.operatorName) cleanItem.operatorName = scopeForReg.username;
            } else if (isNewRecord && !cleanItem.operatorId) {
              // Admin abrindo caixa sem especificar operador: atribui a si mesmo
              cleanItem.operatorId = scopeForReg.userId;
            }

            // Sprint 3C: impede dois caixas abertos para o mesmo operador
            // Valida antecipadamente (pré-upsert) para dar mensagem amigável antes de bater na constraint
            const incomingStatus  = cleanItem.status || 'open';
            const targetOperatorId = cleanItem.operatorId;
            if (isNewRecord && incomingStatus === 'open' && targetOperatorId) {
              const alreadyOpen = await prisma.cashRegister.findFirst({
                where: { operatorId: targetOperatorId, status: 'open' },
                select: { id: true },
              });
              if (alreadyOpen) {
                return res.status(409).json({
                  error: 'Este operador já possui um caixa aberto.',
                  hint: 'Feche o caixa atual antes de abrir um novo.',
                  existingRegisterId: alreadyOpen.id,
                });
              }
            }
          }
          cleanItem.openingBalance = safeParseFloat(cleanItem.openingBalance);
          cleanItem.closingBalance = safeParseFloat(cleanItem.closingBalance);
          cleanItem.totalInCash = safeParseFloat(cleanItem.totalInCash);
          cleanItem.totalPix = safeParseFloat(cleanItem.totalPix);
          cleanItem.totalCard = safeParseFloat(cleanItem.totalCard);
          cleanItem.totalVarejo = safeParseFloat(cleanItem.totalVarejo);
          cleanItem.totalAtacado = safeParseFloat(cleanItem.totalAtacado);
          cleanItem.totalFardo = safeParseFloat(cleanItem.totalFardo);
          cleanItem.profitVarejo = safeParseFloat(cleanItem.profitVarejo);
          cleanItem.profitAtacado = safeParseFloat(cleanItem.profitAtacado);
          cleanItem.profitFardo = safeParseFloat(cleanItem.profitFardo);
          cleanItem.totalIn = safeParseFloat(cleanItem.totalIn);
          cleanItem.totalOut = safeParseFloat(cleanItem.totalOut);
          cleanItem.totalDebito = safeParseFloat(cleanItem.totalDebito);
          cleanItem.totalCredito = safeParseFloat(cleanItem.totalCredito);
          cleanItem.totalParcelado = safeParseFloat(cleanItem.totalParcelado);
          cleanItem.totalCardFees = safeParseFloat(cleanItem.totalCardFees);
          if (cleanItem.countedCash != null) cleanItem.countedCash = safeParseFloat(cleanItem.countedCash);
          if (cleanItem.cashDifference != null) cleanItem.cashDifference = safeParseFloat(cleanItem.cashDifference);
        }
        else if (modelName === 'cashFlow') {
          cleanItem.amount = safeParseFloat(cleanItem.amount);
          if (cleanItem.paymentMethod == null) delete cleanItem.paymentMethod;
          if (cleanItem.orderId == null) delete cleanItem.orderId;
          // Sprint 3B: grava operatorId da sessão se não vier preenchido
          if (req.sessionData?.userId && !cleanItem.operatorId) {
            cleanItem.operatorId = req.sessionData.userId;
          }
        }
        else if (modelName === 'presale') {
          sanitizePresaleItem(cleanItem, safeParseFloat);
          // Sprint 3B: grava operatorId sempre da sessão (nunca confiar no frontend)
          if (req.sessionData?.userId) {
            if (!cleanItem.operatorId) cleanItem.operatorId = req.sessionData.userId;
            if (!cleanItem.createdBy)  cleanItem.createdBy  = req.sessionData.username;
          }
        }
        else if (modelName === 'sale') {
          cleanItem.total = safeParseFloat(cleanItem.total);
          cleanItem.subtotal = safeParseFloat(cleanItem.subtotal);
          cleanItem.deliveryFee = safeParseFloat(cleanItem.deliveryFee);
          cleanItem.discount = safeParseFloat(cleanItem.discount);
          cleanItem.cardFee = safeParseFloat(cleanItem.cardFee);
          if (cleanItem.cardMachineFee !== undefined) cleanItem.cardMachineFee = safeParseFloat(cleanItem.cardMachineFee);
          if (cleanItem.cardBrand !== undefined) cleanItem.cardBrand = cleanItem.cardBrand ? String(cleanItem.cardBrand) : null;
          if (cleanItem.cardInstallments !== undefined) cleanItem.cardInstallments = cleanItem.cardInstallments != null ? parseInt(cleanItem.cardInstallments, 10) || null : null;
          if (cleanItem.amountReceived != null) cleanItem.amountReceived = safeParseFloat(cleanItem.amountReceived);
          else delete cleanItem.amountReceived;
          // Não é coluna do modelo Sale — só usado abaixo para a autorização.
          delete cleanItem.discountOverrideToken;

          // Sprint 1 da auditoria do PDV — Correção 3 (extensão pro sync em
          // lote): esta rota genérica grava discount/preço de item numa venda
          // sem passar pela mesma checagem que já existe em PUT /api/sale/:id.
          // Hoje o frontend nunca chama este endpoint com dados reais (só
          // com array vazio, no logout), mas é uma rota autenticada e
          // alcançável diretamente — sem isso, dava pra contornar a
          // autorização de gerente só chamando este endpoint em vez do PUT.
          const hasSubItemsPayload = !!(subItems && Array.isArray(subItems) && subItems.length > 0);
          const existingSaleForSyncAuth = await prisma.sale.findUnique({ where: { id }, select: { discount: true } });

          const rawItemsForSyncAuth = hasSubItemsPayload
            ? subItems
            : await prisma.saleItem.findMany({
                where: { saleId: id },
                select: { productId: true, unitPrice: true, quantity: true, productName: true, isWholesale: true, isAtacarejo: true, isBox: true, isKit: true, isWeighted: true },
              });
          const existingSyncItemsById = hasSubItemsPayload
            ? new Map((await prisma.saleItem.findMany({ where: { saleId: id }, select: { id: true, unitPrice: true } })).map(it => [it.id, it.unitPrice]))
            : new Map();

          const syncAuthProductIds = [...new Set(rawItemsForSyncAuth.map(si => si.productId).filter(Boolean))];
          const syncAuthProducts = syncAuthProductIds.length > 0
            ? await prisma.product.findMany({
                where: { id: { in: syncAuthProductIds } },
                select: {
                  id: true, sellPrice: true, wholesalePrice: true, atacarejoPrice: true,
                  promoPrice: true, promoActive: true, repricePrice: true, kitPrice: true,
                  pricePerKg: true, boxPrice: true, wholesaleBoxPrice: true, boxQuantity: true,
                },
              })
            : [];
          const syncAuthProductsById = new Map(syncAuthProducts.map(p => [p.id, p]));
          const syncAuthSettings = await prisma.companySettings.findUnique({
            where: { id: 'company' },
            select: { discountAuthThresholdType: true, discountAuthThresholdValue: true },
          });

          try {
            const syncTokens = await prepareOverrideTokens(prisma, collectOverrideTokens(item, rawItemsForSyncAuth));
            saleSyncOverrides = resolveSaleEditAuthorization({
              id,
              cleanDiscount: cleanItem.discount,
              discountOverrideToken: item.discountOverrideToken,
              hasSubItemsPayload,
              rawItems: rawItemsForSyncAuth,
              existingDiscount: existingSaleForSyncAuth ? existingSaleForSyncAuth.discount : null,
              existingItemsById: existingSyncItemsById,
              productsById: syncAuthProductsById,
              settings: syncAuthSettings,
              consumeToken: syncTokens.consume,
            });
            await syncTokens.commit(id);
          } catch (authError) {
            return res.status(403).json({ error: authError.message });
          }
        }
        else if (modelName === 'payable') {
          cleanItem.amount = safeParseFloat(cleanItem.amount);
          if (cleanItem.paidAmount != null) cleanItem.paidAmount = safeParseFloat(cleanItem.paidAmount);
          else delete cleanItem.paidAmount;
          // Estado de pagamento é gerenciado só pelo endpoint /pay — nunca aceito direto do sync
          delete cleanItem.status; delete cleanItem.paidAt; delete cleanItem.cashFlowId;
          if (req.sessionData?.username && !cleanItem.createdBy) cleanItem.createdBy = req.sessionData.username;
        }
        else if (modelName === 'receivable') {
          cleanItem.amount = safeParseFloat(cleanItem.amount);
          if (cleanItem.receivedAmount != null) cleanItem.receivedAmount = safeParseFloat(cleanItem.receivedAmount);
          else delete cleanItem.receivedAmount;
          // Estado de recebimento é gerenciado só pelo endpoint /receive — nunca aceito direto do sync
          delete cleanItem.status; delete cleanItem.receivedAt; delete cleanItem.cashFlowId;
          if (req.sessionData?.username && !cleanItem.createdBy) cleanItem.createdBy = req.sessionData.username;
        }
        else if (modelName === 'purchaseOrder') {
          if (req.sessionData?.username && !cleanItem.createdBy) cleanItem.createdBy = req.sessionData.username;
        }
        else if (modelName === 'presale') {
          if (!cleanItem.orderNumber) {
            const existing = await prisma.presale.findUnique({ where: { id }, select: { orderNumber: true } });
            if (existing?.orderNumber) {
              cleanItem.orderNumber = existing.orderNumber;
            } else {
              const maxOrder = await prisma.presale.aggregate({ _max: { orderNumber: true } });
              cleanItem.orderNumber = (maxOrder._max.orderNumber || 0) + 1;
            }
          }
        }
        // --- FIM SANITIZAÇÃO ---

        // Upsert do modelo principal
        await prisma[modelName].upsert({
          where: { id },
          update: cleanItem,
          create: { id, ...cleanItem }
        });

        // Upsert dos itens aninhados se for Venda, Pedido ou Consumo
        if (subItems && Array.isArray(subItems)) {
          const subModel = modelName === 'sale' ? 'saleItem' :
                           modelName === 'presale' ? 'presaleItem' :
                           modelName === 'internalConsumption' ? 'consumptionItem' :
                           modelName === 'purchaseOrder' ? 'purchaseOrderItem' : null;

          if (subModel) {
            const parentField = modelName === 'sale' ? 'saleId' :
                               modelName === 'presale' ? 'presaleId' :
                               modelName === 'purchaseOrder' ? 'purchaseOrderId' :
                               'internalConsumptionId';

            // Delete existing sub-items that are not in the current sync
            const incomingSubIds = subItems.filter(si => si.id).map(si => si.id.toString());
            if (incomingSubIds.length > 0) {
              await prisma[subModel].deleteMany({
                where: {
                  [parentField]: id,
                  id: { notIn: incomingSubIds }
                }
              });
            } else {
              // If none have IDs, we might be about to overwrite or duplicate, but let's at least clear old ones
              await prisma[subModel].deleteMany({ where: { [parentField]: id } });
            }

            for (const subItem of subItems) {
              const subId = subItem.id ? subItem.id.toString() : `${id}_${subItem.productId}_${Math.random().toString(36).substring(2, 7)}`;

              // PurchaseOrderItem não tem preço/peso/embalagem — só produto + quantidade
              if (subModel === 'purchaseOrderItem') {
                const simpleData = {
                  productId: subItem.productId,
                  productName: subItem.name || subItem.productName || '',
                  quantity: safeParseFloat(subItem.quantity),
                  [parentField]: id
                };
                await prisma[subModel].upsert({
                  where: { id: subId },
                  update: simpleData,
                  create: { id: subId, ...simpleData }
                });
                continue;
              }

              const priceValue = safeParseFloat(subItem.price || subItem.unitPrice);
              const quantityValue = safeParseFloat(subItem.quantity);
              const totalValue = subItem.total != null ? safeParseFloat(subItem.total) : (priceValue * quantityValue);

              // Prepara dados sanitizados para o Prisma
              const updateData = {
                  productId: subItem.productId,
                  productName: subItem.name || subItem.productName,
                  quantity: quantityValue,
                  isWeighted: !!subItem.isWeighted,
                  weightGrams: safeParseFloat(subItem.weightGrams),
                  weightIncrementGrams: safeParseFloat(subItem.weightIncrementGrams),
                  packageCount: safeParseFloat(subItem.packageCount),
                  packageWeightGrams: safeParseFloat(subItem.packageWeightGrams),
                  imageUrl: subItem.imageUrl || null,
                  code: (subItem.code !== undefined && subItem.code !== null) ? parseInt(subItem.code) : null,
                  isCold: !!subItem.isCold,
                  isWholesale: !!subItem.isWholesale,
                  isBox: !!subItem.isBox,
                  isAtacarejo: !!subItem.isAtacarejo,
                  [parentField]: id
              };

              // Campos específicos por modelo - padronizar campos de preço
              if (subModel === 'consumptionItem') {
                updateData.price = priceValue;
                // Removendo campos que não existem no modelo de consumo
                delete updateData.isCold;
                delete updateData.isWholesale;
                delete updateData.isBox;
                delete updateData.isAtacarejo;
              } else {
                updateData.unitPrice = priceValue;
                updateData.total = totalValue;
                updateData.isCold = !!subItem.isCold;
                updateData.unit = subItem.unit || null;
                // isAtacarejo só existe em SaleItem, não em PresaleItem
                if (subModel !== 'saleItem') delete updateData.isAtacarejo;
              }

              await prisma[subModel].upsert({
                where: { id: subId },
                update: updateData,
                create: {
                  id: subId,
                  ...updateData
                }
              });
            }
          }
        }

        // Sprint 1 da auditoria do PDV — Correção 3 (extensão pro sync em
        // lote): log da AÇÃO REALMENTE APLICADA nesta venda — só chega aqui
        // depois que o upsert/sub-itens desta iteração foram persistidos com
        // sucesso. Uma tentativa sem token válido já foi barrada mais acima
        // (res.status(403)) e nunca chega neste ponto.
        if (modelName === 'sale') {
          for (const ov of saleSyncOverrides) {
            auditLog({
              userId: ov.requesterId, username: ov.requesterUsername,
              action: ov.type === 'discount' ? 'DISCOUNT_APPLIED' : 'MANUAL_PRICE_OVERRIDE',
              entityType: ov.type === 'discount' ? 'sale' : 'product',
              entityId: ov.entityId,
              oldValue: ov.oldValue, newValue: ov.newValue,
              meta: { reason: ov.reason, authorizerId: ov.authorizerId, authorizerName: ov.authorizerName, method: ov.method, saleId: id, viaSaleSync: true },
              ip: req.ip,
            });
          }
        }
      }
      io.emit('data:changed', { model: modelName });
      // Categoria mudou (nome/ordem): catálogo público atualiza na hora
      if (modelName === 'category') purgeCatalog();
      res.json({ success: true });
    } catch (error) {
      if (isOpenRegisterConflict(error)) {
        return res.status(409).json({
          error: 'Este operador já possui um caixa aberto.',
          hint: 'Feche o caixa atual antes de abrir um novo.',
        });
      }
      console.error(`ERRO CRÍTICO NA SINCRONIZAÇÃO (${req.params.modelName}):`, error);
      res.status(500).json({
        error: error.message,
        details: error.stack
      });
    }
  });

  // Fast single-record upsert (no deleteMany, much faster than bulk sync)
  app.put(`/api/${modelName}/:id`, requireAuth, ...writeGuards, async (req, res) => {
    try {
      const id = req.params.id;
      const { items: subItems, flows, purchaseHistory, ...cleanItem } = req.body;

      // Livro-caixa: PUT só cria (mesma regra do sync acima) — nunca altera
      // um lançamento existente; saída nova só por admin/gerente ou /api/cashFlow/manual.
      if (modelName === 'cashFlow') {
        if (await prisma.cashFlow.findUnique({ where: { id }, select: { id: true } })) {
          return res.json({ success: true, alreadyExists: true });
        }
        if (cleanItem.type === 'out' && !(await getAccessScope(req)).canViewAll) {
          return res.status(403).json({ error: 'Saída de caixa exige autorização do gerente.' });
        }
      }
      // Sprint 1 — Correção 3: sobreposições (desconto/preço manual) aplicadas
      // com sucesso nesta edição de venda — só viram AuditLog depois que o
      // upsert/sub-itens forem persistidos com sucesso (ver bloco de auditoria
      // mais abaixo).
      let saleEditOverrides = [];

      // Common cleanup
      delete cleanItem._count;
      delete cleanItem.id;

      if (cleanItem.date) cleanItem.date = new Date(cleanItem.date);
      if (cleanItem.openedAt) cleanItem.openedAt = new Date(cleanItem.openedAt);
      if (cleanItem.closedAt) cleanItem.closedAt = new Date(cleanItem.closedAt);

      // Model-specific cleanup (mirrors bulk sync sanitization)
      if (modelName === 'companySettings') {
        // Mesma regra de POST /api/companySettings/sync: vazio mantém, valor novo vai com hash.
        if (!cleanItem.managerPassword) delete cleanItem.managerPassword;
        else if (!looksHashed(cleanItem.managerPassword)) cleanItem.managerPassword = hashPassword(cleanItem.managerPassword);
      }
      if (modelName === 'customer') { delete cleanItem.history; delete cleanItem.active; delete cleanItem.status; }
      else if (modelName === 'unit' || modelName === 'category') { delete cleanItem.active; }
      else if (modelName === 'user') {
        delete cleanItem.role; delete cleanItem.settings; delete cleanItem.status; delete cleanItem.lastLogin;
        // Nunca grava senha em texto puro — mesma lógica do /sync acima.
        if (cleanItem.password) cleanItem.password = hashPassword(cleanItem.password);
        // Invalida cache de role se roleId foi alterado
        invalidateRoleCache(req.params.id);
      }
      else if (modelName === 'cashRegister') {
        delete cleanItem.netTotal;          // receipt calc only
        delete cleanItem.totalPagarDepois;  // not in schema, stored inside closingSnapshot
        delete cleanItem.closedBy;          // not in schema, stored inside closingSnapshot

        // Sprint 3C: impede reabrir um caixa já fechado quando já existe outro aberto para o mesmo operador
        if (cleanItem.status === 'open' && req.sessionData?.userId) {
          const currentReg = await prisma.cashRegister.findUnique({
            where: { id: req.params.id },
            select: { status: true, operatorId: true },
          }).catch(() => null);
          // Só verifica se está REABRINDO (status era 'closed' → passando para 'open')
          if (currentReg && currentReg.status === 'closed') {
            const targetOpId = cleanItem.operatorId || currentReg.operatorId;
            if (targetOpId) {
              const alreadyOpen = await prisma.cashRegister.findFirst({
                where: { operatorId: targetOpId, status: 'open', NOT: { id: req.params.id } },
                select: { id: true },
              });
              if (alreadyOpen) {
                return res.status(409).json({
                  error: 'Este operador já possui um caixa aberto.',
                  hint: 'Feche o caixa atual antes de reabrir este.',
                  existingRegisterId: alreadyOpen.id,
                });
              }
            }
          }
        }

        cleanItem.openingBalance = safeParseFloat(cleanItem.openingBalance);
        if (cleanItem.closingBalance != null) cleanItem.closingBalance = safeParseFloat(cleanItem.closingBalance);
        if (cleanItem.totalInCash != null) cleanItem.totalInCash = safeParseFloat(cleanItem.totalInCash);
        if (cleanItem.totalPix != null) cleanItem.totalPix = safeParseFloat(cleanItem.totalPix);
        if (cleanItem.totalCard != null) cleanItem.totalCard = safeParseFloat(cleanItem.totalCard);
        if (cleanItem.totalVarejo != null) cleanItem.totalVarejo = safeParseFloat(cleanItem.totalVarejo);
        if (cleanItem.totalAtacado != null) cleanItem.totalAtacado = safeParseFloat(cleanItem.totalAtacado);
        if (cleanItem.totalFardo != null) cleanItem.totalFardo = safeParseFloat(cleanItem.totalFardo);
        if (cleanItem.profitVarejo != null) cleanItem.profitVarejo = safeParseFloat(cleanItem.profitVarejo);
        if (cleanItem.profitAtacado != null) cleanItem.profitAtacado = safeParseFloat(cleanItem.profitAtacado);
        if (cleanItem.profitFardo != null) cleanItem.profitFardo = safeParseFloat(cleanItem.profitFardo);
        if (cleanItem.totalIn != null) cleanItem.totalIn = safeParseFloat(cleanItem.totalIn);
        if (cleanItem.totalOut != null) cleanItem.totalOut = safeParseFloat(cleanItem.totalOut);
        if (cleanItem.totalDebito != null) cleanItem.totalDebito = safeParseFloat(cleanItem.totalDebito);
        if (cleanItem.totalCredito != null) cleanItem.totalCredito = safeParseFloat(cleanItem.totalCredito);
        if (cleanItem.totalParcelado != null) cleanItem.totalParcelado = safeParseFloat(cleanItem.totalParcelado);
        if (cleanItem.totalCardFees != null) cleanItem.totalCardFees = safeParseFloat(cleanItem.totalCardFees);
        if (cleanItem.countedCash != null) cleanItem.countedCash = safeParseFloat(cleanItem.countedCash);
        if (cleanItem.cashDifference != null) cleanItem.cashDifference = safeParseFloat(cleanItem.cashDifference);
      }
      else if (modelName === 'presale') {
        // Qualquer operador autenticado pode atualizar qualquer pedido
        // (fila compartilhada — todos veem e gerenciam todos os pedidos)
        sanitizePresaleItem(cleanItem, safeParseFloat);
        // Nunca deixar operatorId ser sobrescrito pelo frontend
        delete cleanItem.operatorId;
      }
      else if (modelName === 'sale') {
        cleanItem.total       = safeParseFloat(cleanItem.total);
        cleanItem.subtotal    = safeParseFloat(cleanItem.subtotal);
        cleanItem.deliveryFee = safeParseFloat(cleanItem.deliveryFee);
        cleanItem.discount    = safeParseFloat(cleanItem.discount);
        cleanItem.cardFee     = safeParseFloat(cleanItem.cardFee);
        if (cleanItem.cardMachineFee !== undefined) cleanItem.cardMachineFee = safeParseFloat(cleanItem.cardMachineFee);
        if (cleanItem.cardBrand !== undefined) cleanItem.cardBrand = cleanItem.cardBrand ? String(cleanItem.cardBrand) : null;
        if (cleanItem.cardInstallments !== undefined) cleanItem.cardInstallments = cleanItem.cardInstallments != null ? parseInt(cleanItem.cardInstallments, 10) || null : null;
        if (cleanItem.amountReceived != null) cleanItem.amountReceived = safeParseFloat(cleanItem.amountReceived);
        else delete cleanItem.amountReceived;
        // Não é coluna do modelo Sale — só usado abaixo para a autorização.
        delete cleanItem.discountOverrideToken;

        // Recalcula total server-side quando itens estão presentes (impede manipulação de preço)
        if (subItems && Array.isArray(subItems) && subItems.length > 0) {
          const recalcItems = subItems.reduce((s, i) => {
            const p = safeParseFloat(i.price || i.unitPrice);
            const q = safeParseFloat(i.quantity);
            return s + Math.round(p * q * 100) / 100;
          }, 0);
          const recalcTotal = Math.round(
            (recalcItems + cleanItem.deliveryFee - cleanItem.discount + cleanItem.cardFee) * 100
          ) / 100;
          if (Math.abs(recalcTotal - cleanItem.total) > 0.02) {
            console.warn(`[AUDITORIA] Venda ${id}: total frontend=${cleanItem.total} recalculado=${recalcTotal} — corrigindo`);
            cleanItem.total = recalcTotal;
          }
        }

        // Sprint 1 da auditoria do PDV — Correção 3 (extensão): mesma
        // checagem do checkout, agora também na edição de venda — mas só
        // quando o desconto ou o preço de um item está de fato MUDANDO
        // nesta edição (ver resolveSaleEditAuthorization em priceAuth.js).
        // Reenviar o mesmo desconto/preço já persistido (ex.: editar só a
        // forma de pagamento) nunca pede autorização de novo.
        const hasSubItemsPayload = subItems && Array.isArray(subItems) && subItems.length > 0;
        const existingSaleForAuth = await prisma.sale.findUnique({ where: { id }, select: { discount: true } });

        const rawItemsForAuth = hasSubItemsPayload
          ? subItems
          : await prisma.saleItem.findMany({
              where: { saleId: id },
              select: { productId: true, unitPrice: true, quantity: true, productName: true, isWholesale: true, isAtacarejo: true, isBox: true, isKit: true, isWeighted: true },
            });
        // Preço anterior de cada item por id — só existe (e só importa) quando
        // o payload realmente trouxe itens pra substituir os atuais.
        const existingItemsById = hasSubItemsPayload
          ? new Map((await prisma.saleItem.findMany({ where: { saleId: id }, select: { id: true, unitPrice: true } })).map(it => [it.id, it.unitPrice]))
          : new Map();

        const saleAuthProductIds = [...new Set(rawItemsForAuth.map(si => si.productId).filter(Boolean))];
        const saleAuthProducts = saleAuthProductIds.length > 0
          ? await prisma.product.findMany({
              where: { id: { in: saleAuthProductIds } },
              select: {
                id: true, sellPrice: true, wholesalePrice: true, atacarejoPrice: true,
                promoPrice: true, promoActive: true, repricePrice: true, kitPrice: true,
                pricePerKg: true, boxPrice: true, wholesaleBoxPrice: true, boxQuantity: true,
              },
            })
          : [];
        const saleAuthProductsById = new Map(saleAuthProducts.map(p => [p.id, p]));
        const saleAuthSettings = await prisma.companySettings.findUnique({
          where: { id: 'company' },
          select: { discountAuthThresholdType: true, discountAuthThresholdValue: true },
        });

        try {
          const editTokens = await prepareOverrideTokens(
            prisma, collectOverrideTokens({ discountOverrideToken: req.body.discountOverrideToken }, rawItemsForAuth)
          );
          saleEditOverrides = resolveSaleEditAuthorization({
            id,
            cleanDiscount: cleanItem.discount,
            discountOverrideToken: req.body.discountOverrideToken,
            hasSubItemsPayload,
            rawItems: rawItemsForAuth,
            existingDiscount: existingSaleForAuth ? existingSaleForAuth.discount : null,
            existingItemsById,
            productsById: saleAuthProductsById,
            settings: saleAuthSettings,
            consumeToken: editTokens.consume,
          });
          await editTokens.commit(id);
        } catch (authError) {
          return res.status(403).json({ error: authError.message });
        }
      }
      else if (modelName === 'products') {
        cleanItem.buyPrice = safeParseFloat(cleanItem.buyPrice);
        cleanItem.sellPrice = safeParseFloat(cleanItem.sellPrice);
        cleanItem.wholesalePrice = safeParseFloat(cleanItem.wholesalePrice);
        cleanItem.boxPrice = safeParseFloat(cleanItem.boxPrice);
        cleanItem.stock = safeParseFloat(cleanItem.stock);
        // Fix 7 — Estoque nunca negativo via API
        if (cleanItem.stock < 0) {
          console.warn(`[AUDITORIA] Produto ${id}: stock negativo bloqueado (${cleanItem.stock})`);
          cleanItem.stock = 0;
        }
      }
      else if (modelName === 'payable') {
        cleanItem.amount = safeParseFloat(cleanItem.amount);
        if (cleanItem.paidAmount != null) cleanItem.paidAmount = safeParseFloat(cleanItem.paidAmount);
        // Estado de pagamento é gerenciado só pelo endpoint /pay
        delete cleanItem.status; delete cleanItem.paidAt; delete cleanItem.cashFlowId;
      }
      else if (modelName === 'receivable') {
        cleanItem.amount = safeParseFloat(cleanItem.amount);
        if (cleanItem.receivedAmount != null) cleanItem.receivedAmount = safeParseFloat(cleanItem.receivedAmount);
        // Estado de recebimento é gerenciado só pelo endpoint /receive
        delete cleanItem.status; delete cleanItem.receivedAt; delete cleanItem.cashFlowId;
      }
      else if (modelName === 'purchaseOrder') {
        if (req.sessionData?.username && !cleanItem.createdBy) cleanItem.createdBy = req.sessionData.username;
      }
      else if (modelName === 'presale') {
        if (!cleanItem.orderNumber) {
          const existing = await prisma.presale.findUnique({ where: { id }, select: { orderNumber: true } });
          if (existing?.orderNumber) {
            cleanItem.orderNumber = existing.orderNumber;
          } else {
            const maxOrder = await prisma.presale.aggregate({ _max: { orderNumber: true } });
            cleanItem.orderNumber = (maxOrder._max.orderNumber || 0) + 1;
          }
        }
      }

      // Usuário existente editado sem trocar a senha: a tela nunca recebe o
      // hash (omit no GET), então o payload vem sem `password` — o upsert
      // exigia o campo no ramo `create` e a edição falhava com 500 (não dava
      // pra mudar nome/cargo/status sem redigitar a senha). Update direto.
      const isUserUpdateWithoutPassword = modelName === 'user' && !cleanItem.password
        && !!(await prisma.user.findUnique({ where: { id }, select: { id: true } }));
      if (isUserUpdateWithoutPassword) {
        await prisma.user.update({ where: { id }, data: cleanItem });
      } else {
        await prisma[modelName].upsert({
          where: { id },
          update: cleanItem,
          create: { id, ...cleanItem },
        });
      }

      // Handle sub-items for sale/presale/purchaseOrder (wrapped in transaction to prevent partial deletes)
      if (subItems && Array.isArray(subItems) && (modelName === 'sale' || modelName === 'presale' || modelName === 'purchaseOrder')) {
        const subModel = modelName === 'sale' ? 'saleItem' : modelName === 'presale' ? 'presaleItem' : 'purchaseOrderItem';
        const parentField = modelName === 'sale' ? 'saleId' : modelName === 'presale' ? 'presaleId' : 'purchaseOrderId';
        const subItemOps = subItems.map(si => {
          const subId = si.id ? si.id.toString() : `${id}_${si.productId}_${Math.random().toString(36).slice(2,7)}`;

          // PurchaseOrderItem não tem preço/peso/embalagem — só produto + quantidade
          if (subModel === 'purchaseOrderItem') {
            const simpleData = {
              productId: si.productId,
              productName: si.name || si.productName || '',
              quantity: safeParseFloat(si.quantity),
              [parentField]: id,
            };
            return prisma[subModel].upsert({
              where: { id: subId },
              update: simpleData,
              create: { id: subId, ...simpleData },
            });
          }

          const unitPrice = safeParseFloat(si.price || si.unitPrice);
          const qty = safeParseFloat(si.quantity);
          const subData = {
            productId: si.productId,
            productName: si.name || si.productName || '',
            quantity: qty,
            unitPrice,
            total: unitPrice * qty,
            code: si.code ? parseInt(si.code) : null,
            imageUrl: si.imageUrl || null,
            isWholesale: !!si.isWholesale,
            isBox: !!si.isBox,
            ...(subModel === 'saleItem' && { isAtacarejo: !!si.isAtacarejo }),
            isCold: !!si.isCold,
            isWeighted: !!si.isWeighted,
            weightGrams: safeParseFloat(si.weightGrams),
            weightIncrementGrams: safeParseFloat(si.weightIncrementGrams),
            packageCount: safeParseFloat(si.packageCount),
            packageWeightGrams: safeParseFloat(si.packageWeightGrams),
            unit: si.unit || null,
            [parentField]: id,
          };
          return prisma[subModel].upsert({
            where: { id: subId },
            update: subData,
            create: { id: subId, ...subData },
          });
        });
        await prisma.$transaction([
          prisma[subModel].deleteMany({ where: { [parentField]: id } }),
          ...subItemOps,
        ]);
      }

      // Audit log para eventos financeiros e de segurança
      const session = req.sessionData;
      if (modelName === 'cashFlow') {
        auditLog({
          userId: session?.userId, username: session?.username,
          action: 'CASHFLOW_CREATED', entityType: 'cashFlow', entityId: id,
          newValue: { type: cleanItem.type, amount: cleanItem.amount, description: cleanItem.description },
          ip: req.ip
        });
      } else if (modelName === 'cashRegister') {
        const regAction = cleanItem.status === 'closed' ? 'REGISTER_CLOSED' : 'REGISTER_OPENED';
        auditLog({
          userId: session?.userId, username: session?.username,
          action: regAction, entityType: 'cashRegister', entityId: id,
          newValue: { status: cleanItem.status, operatorId: cleanItem.operatorId },
          ip: req.ip
        });
      } else if (modelName === 'product' && (cleanItem.sellPrice !== undefined || cleanItem.buyPrice !== undefined)) {
        auditLog({
          userId: session?.userId, username: session?.username,
          action: 'PRICE_CHANGED', entityType: 'product', entityId: id,
          newValue: { sellPrice: cleanItem.sellPrice, buyPrice: cleanItem.buyPrice },
          ip: req.ip
        });
      } else if (modelName === 'sale' && subItems) {
        auditLog({
          userId: session?.userId, username: session?.username,
          action: 'SALE_EDITED', entityType: 'sale', entityId: id,
          newValue: { total: cleanItem.total, items: subItems?.length },
          ip: req.ip
        });
      }

      // Sprint 1 da auditoria do PDV — Correção 3 (extensão): log da AÇÃO
      // REALMENTE APLICADA na edição de venda — só chega aqui depois que o
      // upsert/sub-itens foram persistidos com sucesso. Uma tentativa sem
      // token válido já foi barrada mais acima (res.status(403)) e nunca
      // chega neste ponto.
      if (modelName === 'sale') {
        for (const ov of saleEditOverrides) {
          auditLog({
            userId: ov.requesterId, username: ov.requesterUsername,
            action: ov.type === 'discount' ? 'DISCOUNT_APPLIED' : 'MANUAL_PRICE_OVERRIDE',
            entityType: ov.type === 'discount' ? 'sale' : 'product',
            entityId: ov.entityId,
            oldValue: ov.oldValue, newValue: ov.newValue,
            meta: { reason: ov.reason, authorizerId: ov.authorizerId, authorizerName: ov.authorizerName, method: ov.method, saleId: id, viaSaleEdit: true },
            ip: req.ip,
          });
        }
      }

      if (SIMPLE_PUSH_MODELS.has(modelName)) {
        let _pushed = await prisma[modelName].findUnique({ where: { id } }).catch(() => null);
        if (_pushed) {
          // companySettings: push sem a logo (~2 MB) — clientes preservam a logo em memória.
          // Nunca leva senha gerencial nem hash de senha de usuário.
          if (modelName === 'companySettings') { _pushed = withoutSettingsSecrets(_pushed); delete _pushed.logoUrl; }
          if (modelName === 'user') _pushed = withoutUserSecrets(_pushed);
          emitPush(modelName, 'update', _pushed);
        }
        else io.emit('data:changed', { model: modelName });
      } else {
        io.emit('data:changed', { model: modelName });
      }
      if (modelName === 'category') purgeCatalog();
      res.json({ success: true });
    } catch (error) {
      if (isOpenRegisterConflict(error)) {
        return res.status(409).json({
          error: 'Este operador já possui um caixa aberto.',
          hint: 'Feche o caixa atual antes de abrir um novo.',
        });
      }
      res.status(500).json({ error: error.message });
    }
  });

  // Delete One — cashFlow e sale têm rotas específicas registradas ANTES desta
  app.delete(`/api/${modelName}/:id`, requireAuth, ...writeGuards, async (req, res) => {
    try {
      if (modelName === 'cashRegister') {
        // Impede exclusão de caixa que já foi fechado
        const reg = await prisma.cashRegister.findUnique({ where: { id: req.params.id } });
        if (reg?.status === 'closed') {
          return res.status(403).json({ error: 'Caixa fechado não pode ser excluído.' });
        }
        await prisma.cashFlow.deleteMany({ where: { registerId: req.params.id } });
      }
      if (modelName === 'presale') {
        // Verificação de ownership antes de deletar
        const deletePresaleScope = await getAccessScope(req);
        if (!deletePresaleScope.canViewAll) {
          const existingPresale = await prisma.presale.findUnique({ where: { id: req.params.id }, select: { operatorId: true } });
          if (!existingPresale) return res.status(404).json({ error: 'Pedido não encontrado.' });
          // operatorId null (pedido externo/legado) ou de outro operador → somente admin pode excluir
          if (existingPresale.operatorId === null || existingPresale.operatorId !== deletePresaleScope.userId) {
            auditLog({
              userId: req.sessionData?.userId, username: req.sessionData?.username,
              action: 'PRESALE_DELETE_BLOCKED', entityType: 'presale', entityId: req.params.id,
              meta: { reason: existingPresale.operatorId === null ? 'no_owner' : 'not_owner', presaleOperatorId: existingPresale.operatorId },
              ip: req.ip
            });
            return res.status(403).json({ error: 'Você não tem permissão para excluir este pedido.' });
          }
        }
        // Deleta itens filhos antes do pai (garante funcionamento mesmo sem cascade no DB)
        await prisma.presaleItem.deleteMany({ where: { presaleId: req.params.id } });
      }
      if (modelName === 'sale') {
        // F8 (auditoria de estoque): uma venda ainda ATIVA (não cancelada)
        // decrementou estoque de verdade no banco. Excluí-la direto apagava
        // o registro sem nunca devolver esse estoque e sem deixar rastro de
        // que a baixa aconteceu (a venda simplesmente sumia do histórico).
        // Exige cancelar primeiro — /api/sales/:id/cancel já devolve o
        // estoque corretamente (inclusive componentes de kit) antes de
        // permitir a exclusão.
        const saleToDelete = await prisma.sale.findUnique({ where: { id: req.params.id }, select: { status: true } });
        if (saleToDelete && saleToDelete.status !== 'cancelled') {
          return res.status(409).json({
            error: 'Esta venda ainda está ativa e afeta o estoque. Cancele a venda antes de excluí-la.',
            hint: 'Use POST /api/sales/:id/cancel para cancelar (devolve o estoque) e depois exclua.',
          });
        }
        await prisma.saleItem.deleteMany({ where: { saleId: req.params.id } });
      }
      if (modelName === 'purchaseOrder') {
        await prisma.purchaseOrderItem.deleteMany({ where: { purchaseOrderId: req.params.id } });
      }
      try {
        await prisma[modelName].delete({ where: { id: req.params.id } });
      } catch (e) {
        // P2025 = record not found — already deleted, treat as success (idempotent)
        if (e.code === 'P2025') return res.json({ success: true });
        throw e;
      }

      auditLog({
        userId: req.sessionData?.userId, username: req.sessionData?.username,
        action: `${modelName.toUpperCase()}_DELETED`, entityType: modelName, entityId: req.params.id,
        ip: req.ip
      });

      if (SIMPLE_PUSH_MODELS.has(modelName)) emitPush(modelName, 'delete', { id: req.params.id });
      else io.emit('data:changed', { model: modelName });
      if (modelName === 'category') purgeCatalog();
      res.json({ success: true });
    } catch (error) {
      console.error(`Erro ao deletar ${modelName} ${req.params.id}:`, error);
      res.status(500).json({ error: error.message });
    }
  });
});

}
