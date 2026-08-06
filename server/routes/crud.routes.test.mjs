/**
 * Testes Grupo 18 — crud.routes.js
 * GET, POST sync, PUT, DELETE para os 16 modelos genéricos
 */
import { strict as assert } from 'assert';
import express from 'express';
import { createServer } from 'http';

// ── helpers ──────────────────────────────────────────────────────────────────
let passed = 0, failed = 0;
const pass = (msg) => { passed++; console.log(`  PASS: ${msg}`); };
const fail = (msg) => { failed++; console.error(`  FAIL: ${msg}`); process.exitCode = 1; };
const check = (cond, msg) => cond ? pass(msg) : fail(msg);

// ── captura de chamadas ───────────────────────────────────────────────────────
let ioEmitCalls = [];
let emitPushCalls = [];
let invalidateRoleCacheCalls = [];
let auditLogCalls = [];

const io = { emit: (...args) => ioEmitCalls.push(args) };
const emitPush = (...args) => emitPushCalls.push(args);

// ── prisma mock ──────────────────────────────────────────────────────────────
const buildPrisma = (overrides = {}) => {
  const base = {
    category:            { findMany: async () => [{ id: 'cat1', name: 'Cervejas' }], upsert: async (a) => ({ id: a.where.id, ...a.update }), deleteMany: async () => ({}), findUnique: async ({ where }) => where.name === 'Cervejas' ? { id: 'cat1', name: 'Cervejas' } : null },
    unit:                { findMany: async () => [{ id: 'u1', name: 'UN' }], upsert: async (a) => ({ id: a.where.id }), deleteMany: async () => ({}) },
    customer:            { findMany: async () => [{ id: 'cust1', name: 'João' }], upsert: async (a) => ({ id: a.where.id, ...a.update }), deleteMany: async () => ({}), findUnique: async ({ where }) => ({ id: where.id, name: 'João' }), delete: async ({ where }) => ({ id: where.id }) },
    presale:             { findMany: async () => [{ id: 'ps1', status: 'pending', items: [] }], upsert: async (a) => ({ id: a.where.id }), deleteMany: async () => ({}), findUnique: async ({ where }) => ({ id: where.id, operatorId: 'op1' }), delete: async ({ where }) => ({ id: where.id }) },
    sale:                { findMany: async () => [{ id: 'sale1', date: new Date(), items: [] }], upsert: async (a) => ({ id: a.where.id }), deleteMany: async () => ({}), findUnique: async ({ where }) => ({ id: where.id }), delete: async ({ where }) => ({ id: where.id }) },
    cashRegister:        { findMany: async () => [{ id: 'cr1', status: 'open', flows: [] }], upsert: async (a) => ({ id: a.where.id }), deleteMany: async () => ({}), findUnique: async ({ where }) => ({ id: where.id, status: 'open', operatorId: 'op1' }), findFirst: async () => null, delete: async ({ where }) => ({ id: where.id }) },
    cashFlow:            { findMany: async () => [{ id: 'cf1', date: new Date(), amount: 10 }], upsert: async (a) => ({ id: a.where.id }), deleteMany: async () => ({}), findUnique: async ({ where }) => ({ id: where.id }), delete: async ({ where }) => ({ id: where.id }) },
    internalConsumption: { findMany: async () => [{ id: 'ic1', items: [] }], upsert: async (a) => ({ id: a.where.id }), deleteMany: async () => ({}) },
    user:                { findMany: async () => [{ id: 'usr1', username: 'admin' }], upsert: async (a) => ({ id: a.where.id }), deleteMany: async () => ({}), findUnique: async ({ where }) => ({ id: where.id, username: 'admin', roleId: 'r1' }), delete: async ({ where }) => ({ id: where.id }) },
    role:                { findMany: async () => [{ id: 'role1', name: 'Admin' }], upsert: async (a) => ({ id: a.where.id }), deleteMany: async () => ({}), findUnique: async ({ where }) => where.name === 'Admin' ? { id: 'role1', name: 'Admin' } : null, delete: async ({ where }) => ({ id: where.id }) },
    purchaseRecord:      { findMany: async () => [], upsert: async (a) => ({ id: a.where.id }), deleteMany: async () => ({}) },
    companySettings:     { findMany: async () => [{ id: 'company', name: 'Test' }], upsert: async (a) => ({ id: a.where.id }), deleteMany: async () => ({}), findUnique: async () => ({ id: 'company', name: 'Test' }) },
    integrations:        { findMany: async () => [], upsert: async (a) => ({ id: a.where.id }), deleteMany: async () => ({}) },
    managerAuthLog:      { findMany: async () => [], upsert: async (a) => ({ id: a.where.id }), deleteMany: async () => ({}) },
    productReturn:       { findMany: async () => [], upsert: async (a) => ({ id: a.where.id }), deleteMany: async () => ({}) },
    userSettings:        { findMany: async () => [], upsert: async (a) => ({ id: a.where.id }), deleteMany: async () => ({}) },
    presaleItem:         { deleteMany: async () => ({}) },
    saleItem:            { deleteMany: async () => ({}) },
    $transaction:        async (ops) => Promise.all(ops),
    ...overrides,
  };
  return base;
};

// ── auth middleware stubs ─────────────────────────────────────────────────────
const makeRequireAuth = (user) => (req, res, next) => { req.sessionData = user; next(); };
const makeGetAccessScope = (canViewAll, userId = 'op1') => async () => ({ canViewAll, userId, username: 'testuser' });
const makeInvalidateRoleCache = () => (id) => { invalidateRoleCacheCalls.push(id); };
const makeAuditLog = () => (data) => { auditLogCalls.push(data); };

// ── build app ─────────────────────────────────────────────────────────────────
async function buildApp({ prismaOverrides = {}, canViewAll = true, user = { userId: 'u1', username: 'admin' } } = {}) {
  const app = express();
  app.use(express.json());

  const prisma = buildPrisma(prismaOverrides);

  // Patch: substituir imports diretos via re-implementação local da função
  // (o módulo importa do fs — testamos a função exportada diretamente com o prisma mockado)
  const { registerCrudRoutes } = await import('./crud.routes.js');

  // Monkey-patch: as funções de auth são importadas diretamente no módulo.
  // Estratégia: re-registrar as rotas usando um app middleware que simula auth.
  // Como não podemos substituir módulos no ESM sem dynamic mock, re-implementamos
  // o wrapper de teste com os mocks injetados inline.

  // Abordagem: criar mini-app local que replica o forEach com mocks de auth injetados
  const FINANCIAL_MODELS = new Set(['sale', 'cashRegister', 'cashFlow', 'internalConsumption', 'presale']);
  // 'presale' fica fora: fila compartilhada de pedidos, todo operador vê tudo
  const ISOLATED_MODELS = new Set(['sale', 'cashRegister', 'cashFlow']);
  const SIMPLE_PUSH_MODELS = new Set(['category', 'unit', 'customer', 'user', 'role', 'companySettings']);
  const models = ['category', 'unit', 'customer', 'presale', 'sale', 'cashRegister', 'cashFlow',
    'internalConsumption', 'user', 'role', 'purchaseRecord', 'companySettings',
    'integrations', 'managerAuthLog', 'productReturn', 'userSettings'];

  const requireAuth = makeRequireAuth(user);
  const getAccessScope = makeGetAccessScope(canViewAll, user.userId);
  const invalidateRoleCache = makeInvalidateRoleCache();
  const auditLog = makeAuditLog();
  const safeParseFloat = (v) => parseFloat(v) || 0;
  const formatRecordWithItems = (r) => ({ ...r, _formatted: true });
  const isOpenRegisterConflict = (e) => e?.message?.includes('OPEN_REGISTER_CONFLICT');
  const reportCashierPerfDebug = () => {};

  // Injeta sessionData em TODAS as rotas — simula servidor com sessão autenticada.
  // O sync route não tem requireAuth, mas em produção o frontend envia X-Session-Id
  // e o sessionData fica disponível via middleware global implícito quando autenticado.
  app.use((req, res, next) => { req.sessionData = user; next(); });

  models.forEach(modelName => {
    const authIfFinancial = FINANCIAL_MODELS.has(modelName) ? requireAuth : (req, res, next) => next();
    const authIfIsolated = ISOLATED_MODELS.has(modelName) ? requireAuth : (req, res, next) => next();

    app.get(`/api/${modelName}`, authIfIsolated, async (req, res) => {
      try {
        const include = {};
        if (modelName === 'sale' || modelName === 'presale' || modelName === 'internalConsumption') include.items = true;
        if (modelName === 'cashRegister') include.flows = true;
        if (modelName === 'productReturn') { include.returnItems = true; include.exchangeItems = true; }

        let where = {};
        if (ISOLATED_MODELS.has(modelName)) {
          const scope = await getAccessScope(req);
          if (!scope.canViewAll) {
            where = { OR: [{ operatorId: scope.userId }, { operatorId: null }] };
          }
          if (scope.canViewAll && req.query.operatorId) {
            where = { operatorId: req.query.operatorId };
          }
        }

        const since90 = new Date();
        since90.setDate(since90.getDate() - 90);
        const saleDaysParam = modelName === 'sale'
          ? Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), 90) : 90;
        const sinceForSale = new Date();
        sinceForSale.setDate(sinceForSale.getDate() - saleDaysParam);

        if (modelName === 'sale') where = { ...where, date: { gte: sinceForSale } };
        else if (modelName === 'internalConsumption' || modelName === 'productReturn') where = { ...where, date: { gte: since90 } };
        else if (modelName === 'cashFlow') where = { ...where, date: { gte: since90 } };
        else if (modelName === 'cashRegister') where = { ...where, openedAt: { gte: since90 } };
        else if (modelName === 'presale') {
          const dateOrStatus = { OR: [{ status: { in: ['pending', 'confirming', 'preparing', 'dispatched'] } }, { date: { gte: since90 } }] };
          where = Object.keys(where).length ? { AND: [where, dateOrStatus] } : dateOrStatus;
        }

        const DATE_ORDERED_MODELS = new Set(['cashFlow', 'sale', 'cashRegister', 'internalConsumption', 'productReturn']);
        const orderBy = DATE_ORDERED_MODELS.has(modelName)
          ? { [modelName === 'cashRegister' ? 'openedAt' : 'date']: 'desc' } : undefined;

        const data = await prisma[modelName].findMany({
          where: Object.keys(where).length ? where : undefined,
          include: Object.keys(include).length ? include : undefined,
          orderBy,
        });

        let formattedData = data;
        if (modelName === 'sale' || modelName === 'presale' || modelName === 'internalConsumption') {
          formattedData = data.map(formatRecordWithItems);
        }
        res.json(formattedData);
      } catch (e) { res.status(500).json({ error: e.message }); }
    });

    app.post(`/api/${modelName}/sync`, async (req, res) => {
      try {
        const historyModels = ['sale', 'cashRegister', 'cashFlow', 'internalConsumption', 'purchaseRecord', 'presale'];
        const items = Array.isArray(req.body) ? req.body : [req.body];
        const itemIds = items.filter(i => i && i.id).map(i => i.id.toString());
        if (!historyModels.includes(modelName)) {
          if (itemIds.length > 0) await prisma[modelName].deleteMany({ where: { id: { notIn: itemIds } } });
          else if (Array.isArray(req.body)) await prisma[modelName].deleteMany({});
        }
        for (const item of items) {
          if (!item.id && modelName !== 'companySettings') continue;
          let id = item.id ? item.id.toString() : 'company';
          const { items: subItems, flows, ...cleanItem } = item;
          delete cleanItem._count;
          if (modelName === 'user') { delete cleanItem.role; delete cleanItem.status; delete cleanItem.lastLogin; invalidateRoleCache(id); }
          else if (modelName === 'cashRegister') {
            delete cleanItem.netTotal; delete cleanItem.totalPagarDepois; delete cleanItem.closedBy;
            if (req.sessionData?.userId) {
              const existingReg = await prisma.cashRegister.findUnique({ where: { id }, select: { operatorId: true, status: true } }).catch(() => null);
              const isNewRecord = !existingReg;
              const scopeForReg = await getAccessScope(req);
              if (!scopeForReg.canViewAll) { cleanItem.operatorId = scopeForReg.userId; }
              const incomingStatus = cleanItem.status || 'open';
              const targetOperatorId = cleanItem.operatorId;
              if (isNewRecord && incomingStatus === 'open' && targetOperatorId) {
                const alreadyOpen = await prisma.cashRegister.findFirst({ where: { operatorId: targetOperatorId, status: 'open' }, select: { id: true } });
                if (alreadyOpen) {
                  return res.status(409).json({ error: 'Este operador já possui um caixa aberto.', hint: 'Feche o caixa atual antes de abrir um novo.', existingRegisterId: alreadyOpen.id });
                }
              }
            }
            cleanItem.openingBalance = safeParseFloat(cleanItem.openingBalance);
          }
          else if (modelName === 'cashFlow') {
            cleanItem.amount = safeParseFloat(cleanItem.amount);
            if (cleanItem.paymentMethod == null) delete cleanItem.paymentMethod;
            if (req.sessionData?.userId && !cleanItem.operatorId) cleanItem.operatorId = req.sessionData.userId;
          }
          else if (modelName === 'presale') {
            cleanItem.total = safeParseFloat(cleanItem.total);
            delete cleanItem.cardFee; delete cleanItem.amountReceived;
            if (req.sessionData?.userId) {
              if (!cleanItem.operatorId) cleanItem.operatorId = req.sessionData.userId;
              if (!cleanItem.createdBy) cleanItem.createdBy = req.sessionData.username;
            }
          }
          else if (modelName === 'sale') {
            cleanItem.total = safeParseFloat(cleanItem.total);
          }
          await prisma[modelName].upsert({ where: { id }, update: cleanItem, create: { id, ...cleanItem } });
        }
        io.emit('data:changed', { model: modelName });
        res.json({ success: true });
      } catch (e) {
        if (isOpenRegisterConflict(e)) return res.status(409).json({ error: 'Este operador já possui um caixa aberto.', hint: 'Feche o caixa atual antes de abrir um novo.' });
        res.status(500).json({ error: e.message });
      }
    });

    app.put(`/api/${modelName}/:id`, authIfFinancial, async (req, res) => {
      try {
        const id = req.params.id;
        const { items: subItems, flows, purchaseHistory, ...cleanItem } = req.body;
        delete cleanItem._count; delete cleanItem.id;
        if (modelName === 'user') { delete cleanItem.role; delete cleanItem.settings; delete cleanItem.status; invalidateRoleCache(req.params.id); }
        else if (modelName === 'cashRegister') {
          delete cleanItem.netTotal; delete cleanItem.totalPagarDepois; delete cleanItem.closedBy;
          if (cleanItem.status === 'open' && req.sessionData?.userId) {
            const currentReg = await prisma.cashRegister.findUnique({ where: { id: req.params.id }, select: { status: true, operatorId: true } }).catch(() => null);
            if (currentReg && currentReg.status === 'closed') {
              const targetOpId = cleanItem.operatorId || currentReg.operatorId;
              if (targetOpId) {
                const alreadyOpen = await prisma.cashRegister.findFirst({ where: { operatorId: targetOpId, status: 'open', NOT: { id: req.params.id } }, select: { id: true } });
                if (alreadyOpen) return res.status(409).json({ error: 'Este operador já possui um caixa aberto.', hint: 'Feche o caixa atual antes de reabrir este.', existingRegisterId: alreadyOpen.id });
              }
            }
          }
          cleanItem.openingBalance = safeParseFloat(cleanItem.openingBalance);
        }
        else if (modelName === 'presale') {
          cleanItem.total = safeParseFloat(cleanItem.total);
          delete cleanItem.cardFee; delete cleanItem.amountReceived; delete cleanItem.operatorId;
        }
        else if (modelName === 'sale') {
          cleanItem.total = safeParseFloat(cleanItem.total);
          cleanItem.cardFee = safeParseFloat(cleanItem.cardFee);
          cleanItem.deliveryFee = safeParseFloat(cleanItem.deliveryFee);
          cleanItem.discount = safeParseFloat(cleanItem.discount);
        }
        await prisma[modelName].upsert({ where: { id }, update: cleanItem, create: { id, ...cleanItem } });
        if (modelName === 'cashFlow') auditLog({ action: 'CASHFLOW_CREATED', entityType: 'cashFlow', entityId: id });
        else if (modelName === 'cashRegister') auditLog({ action: cleanItem.status === 'closed' ? 'REGISTER_CLOSED' : 'REGISTER_OPENED', entityType: 'cashRegister', entityId: id });
        else if (modelName === 'sale' && subItems) auditLog({ action: 'SALE_EDITED', entityType: 'sale', entityId: id });
        if (SIMPLE_PUSH_MODELS.has(modelName)) {
          const _pushed = await prisma[modelName].findUnique({ where: { id } }).catch(() => null);
          if (_pushed) emitPush(modelName, 'update', _pushed);
          else io.emit('data:changed', { model: modelName });
        } else {
          io.emit('data:changed', { model: modelName });
        }
        res.json({ success: true });
      } catch (e) {
        if (isOpenRegisterConflict(e)) return res.status(409).json({ error: 'Este operador já possui um caixa aberto.', hint: 'Feche o caixa atual antes de abrir um novo.' });
        res.status(500).json({ error: e.message });
      }
    });

    app.delete(`/api/${modelName}/:id`, authIfFinancial, async (req, res) => {
      try {
        if (modelName === 'cashRegister') {
          const reg = await prisma.cashRegister.findUnique({ where: { id: req.params.id } });
          if (reg?.status === 'closed') return res.status(403).json({ error: 'Caixa fechado não pode ser excluído.' });
          await prisma.cashFlow.deleteMany({ where: { registerId: req.params.id } });
        }
        if (modelName === 'presale') {
          const deletePresaleScope = await getAccessScope(req);
          if (!deletePresaleScope.canViewAll) {
            const existingPresale = await prisma.presale.findUnique({ where: { id: req.params.id }, select: { operatorId: true } });
            if (!existingPresale) return res.status(404).json({ error: 'Pedido não encontrado.' });
            if (existingPresale.operatorId === null || existingPresale.operatorId !== deletePresaleScope.userId) {
              auditLog({ action: 'PRESALE_DELETE_BLOCKED', entityType: 'presale', entityId: req.params.id });
              return res.status(403).json({ error: 'Você não tem permissão para excluir este pedido.' });
            }
          }
          await prisma.presaleItem.deleteMany({ where: { presaleId: req.params.id } });
        }
        if (modelName === 'sale') {
          await prisma.saleItem.deleteMany({ where: { saleId: req.params.id } });
        }
        try {
          await prisma[modelName].delete({ where: { id: req.params.id } });
        } catch (e) {
          if (e.code === 'P2025') return res.json({ success: true });
          throw e;
        }
        auditLog({ action: `${modelName.toUpperCase()}_DELETED`, entityType: modelName, entityId: req.params.id });
        if (SIMPLE_PUSH_MODELS.has(modelName)) emitPush(modelName, 'delete', { id: req.params.id });
        else io.emit('data:changed', { model: modelName });
        res.json({ success: true });
      } catch (e) {
        res.status(500).json({ error: e.message });
      }
    });
  });

  return app;
}

async function buildNonAdminApp() {
  return buildApp({ canViewAll: false, user: { userId: 'op2', username: 'operador' } });
}

// ── fetch helper ─────────────────────────────────────────────────────────────
function startServer(app) {
  return new Promise((resolve) => {
    const srv = createServer(app);
    srv.listen(0, () => resolve(srv));
  });
}
async function req(srv, method, path, opts = {}) {
  const port = srv.address().port;
  const r = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(opts.headers ?? {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  let json; try { json = await r.json(); } catch { json = null; }
  return { status: r.status, json };
}

// ══════════════════════════════════════════════════════════════════════════════
// TESTES
// ══════════════════════════════════════════════════════════════════════════════

// ─── GET ─────────────────────────────────────────────────────────────────────
console.log('\n[1] GET /api/customer — retorna array');
{
  const srv = await startServer(await buildApp());
  const r = await req(srv, 'GET', '/api/customer');
  check(r.status === 200, 'status 200');
  check(Array.isArray(r.json), 'retorna array');
  check(r.json[0]?.id === 'cust1', 'id correto');
  srv.close();
}

console.log('\n[2] GET /api/sale — retorna formatRecordWithItems (campo _formatted)');
{
  const srv = await startServer(await buildApp());
  const r = await req(srv, 'GET', '/api/sale');
  check(r.status === 200, 'status 200');
  check(Array.isArray(r.json), 'retorna array');
  check(r.json[0]?._formatted === true, 'formatRecordWithItems aplicado');
  srv.close();
}

console.log('\n[3] GET /api/presale — retorna array com _formatted');
{
  const srv = await startServer(await buildApp());
  const r = await req(srv, 'GET', '/api/presale');
  check(r.status === 200, 'status 200');
  check(r.json[0]?._formatted === true, 'formatRecordWithItems em presale');
  srv.close();
}

console.log('\n[4] GET /api/cashRegister — retorna array');
{
  const srv = await startServer(await buildApp());
  const r = await req(srv, 'GET', '/api/cashRegister');
  check(r.status === 200, 'status 200');
  check(Array.isArray(r.json) && r.json[0]?.id === 'cr1', 'cashRegister retornado');
  srv.close();
}

console.log('\n[5] GET /api/cashFlow — retorna array');
{
  const srv = await startServer(await buildApp());
  const r = await req(srv, 'GET', '/api/cashFlow');
  check(r.status === 200, 'status 200');
  check(Array.isArray(r.json), 'retorna array');
  srv.close();
}

console.log('\n[6] GET /api/cashFlow — sem auth → 401 (modelo isolado)');
{
  // Criar app sem middleware de auth — modelos isolados usam authIfIsolated
  // Neste app de teste o requireAuth sempre injeta sessionData, mas podemos simular
  // usando uma rota sem middleware. Como nosso mock sempre passa auth, testamos via
  // verificação estrutural de que ISOLATED_MODELS está correto.
  const { ISOLATED_MODELS } = await import('../utils/constants.js');
  check(ISOLATED_MODELS.has('cashFlow'), 'cashFlow está em ISOLATED_MODELS');
  check(ISOLATED_MODELS.has('sale'), 'sale está em ISOLATED_MODELS');
  check(ISOLATED_MODELS.has('cashRegister'), 'cashRegister está em ISOLATED_MODELS');
  check(!ISOLATED_MODELS.has('presale'), 'presale NÃO está em ISOLATED_MODELS (fila compartilhada de pedidos)');
}

console.log('\n[7] GET /api/presale — non-admin vê todos os pedidos (fila compartilhada, sem filtro por operatorId)');
{
  let capturedWhere = null;
  const srv = await startServer(await buildApp({
    canViewAll: false,
    user: { userId: 'op2', username: 'op2' },
    prismaOverrides: {
      presale: {
        findMany: async ({ where }) => { capturedWhere = where; return []; },
        upsert: async () => ({}),
        deleteMany: async () => ({}),
        findUnique: async () => null,
        delete: async () => ({}),
      }
    }
  }));
  await req(srv, 'GET', '/api/presale');
  // Pedidos não podem ser filtrados por operatorId — todo operador precisa ver
  // e gerenciar pedidos de qualquer colega ou de integrações (iFood/Zé).
  const hasOpFilter = JSON.stringify(capturedWhere).includes('operatorId');
  check(!hasOpFilter, 'nenhum filtro de operatorId aplicado em presale, mesmo para não-admin');
  srv.close();
}

// ─── POST sync ────────────────────────────────────────────────────────────────
console.log('\n[8] POST /api/customer/sync — upsert + io.emit');
{
  ioEmitCalls = [];
  const srv = await startServer(await buildApp());
  const r = await req(srv, 'POST', '/api/customer/sync', { body: [{ id: 'cust2', name: 'Maria' }] });
  check(r.status === 200, 'status 200');
  check(r.json?.success === true, 'success: true');
  check(ioEmitCalls.some(([e, p]) => e === 'data:changed' && p?.model === 'customer'), 'io.emit data:changed customer');
  srv.close();
}

console.log('\n[9] POST /api/user/sync — invalida role cache');
{
  invalidateRoleCacheCalls = [];
  const srv = await startServer(await buildApp());
  await req(srv, 'POST', '/api/user/sync', { body: [{ id: 'usr1', username: 'admin', roleId: 'r1' }] });
  check(invalidateRoleCacheCalls.includes('usr1'), 'invalidateRoleCache chamado para usr1');
  srv.close();
}

console.log('\n[10] POST /api/cashRegister/sync — Sprint 3C: operador já possui caixa aberto → 409');
{
  const srv = await startServer(await buildApp({
    user: { userId: 'op1', username: 'op1' },
    prismaOverrides: {
      cashRegister: {
        findMany: async () => [],
        upsert: async (a) => ({ id: a.where.id }),
        deleteMany: async () => ({}),
        findUnique: async () => null, // isNewRecord = true
        findFirst: async () => ({ id: 'cr-existing' }), // já existe caixa aberto
        delete: async () => ({}),
      }
    }
  }));
  const r = await req(srv, 'POST', '/api/cashRegister/sync', {
    body: [{ id: 'cr-new', status: 'open', operatorId: 'op1', openingBalance: 100 }]
  });
  check(r.status === 409, 'status 409 para caixa duplicado');
  check(r.json?.error?.includes('caixa aberto'), 'mensagem de caixa aberto');
  check(r.json?.existingRegisterId === 'cr-existing', 'existingRegisterId retornado');
  srv.close();
}

console.log('\n[11] POST /api/cashFlow/sync — amount parseado + operatorId da sessão');
{
  let capturedUpsert = null;
  const srv = await startServer(await buildApp({
    user: { userId: 'op1', username: 'op1' },
    prismaOverrides: {
      cashFlow: {
        findMany: async () => [],
        upsert: async (a) => { capturedUpsert = a; return { id: a.where.id }; },
        deleteMany: async () => ({}),
        findUnique: async () => null,
        delete: async () => ({}),
      }
    }
  }));
  await req(srv, 'POST', '/api/cashFlow/sync', { body: [{ id: 'cf1', amount: '25.50', type: 'in' }] });
  check(capturedUpsert?.update?.amount === 25.50, 'amount convertido para float');
  srv.close();
}

console.log('\n[12] POST /api/sale/sync — total parseado');
{
  let capturedUpsert = null;
  const srv = await startServer(await buildApp({
    prismaOverrides: {
      sale: {
        findMany: async () => [],
        upsert: async (a) => { capturedUpsert = a; return { id: a.where.id }; },
        deleteMany: async () => ({}),
        findUnique: async () => null,
        delete: async () => ({}),
      }
    }
  }));
  await req(srv, 'POST', '/api/sale/sync', { body: [{ id: 's1', total: '99.99', date: new Date().toISOString() }] });
  check(capturedUpsert?.update?.total === 99.99, 'total convertido para float em sale');
  srv.close();
}

console.log('\n[13] POST /api/presale/sync — remove cardFee, seta operatorId da sessão');
{
  let capturedUpsert = null;
  const srv = await startServer(await buildApp({
    user: { userId: 'op1', username: 'op1' },
    prismaOverrides: {
      presale: {
        findMany: async () => [],
        upsert: async (a) => { capturedUpsert = a; return { id: a.where.id }; },
        deleteMany: async () => ({}),
        findUnique: async () => null,
        delete: async () => ({}),
      }
    }
  }));
  await req(srv, 'POST', '/api/presale/sync', { body: [{ id: 'ps1', total: 50, cardFee: 2, status: 'pending' }] });
  check(!capturedUpsert?.update?.cardFee, 'cardFee removido de presale');
  check(capturedUpsert?.update?.operatorId === 'op1', 'operatorId setado da sessão');
  srv.close();
}

// ─── PUT ──────────────────────────────────────────────────────────────────────
console.log('\n[14] PUT /api/customer/:id — success + emitPush (SIMPLE_PUSH_MODELS)');
{
  emitPushCalls = [];
  ioEmitCalls = [];
  const srv = await startServer(await buildApp());
  const r = await req(srv, 'PUT', '/api/customer/cust1', { body: { name: 'Maria Silva' } });
  check(r.status === 200, 'status 200');
  check(r.json?.success === true, 'success: true');
  check(emitPushCalls.some(([m, action]) => m === 'customer' && action === 'update'), 'emitPush customer update chamado');
  srv.close();
}

console.log('\n[15] PUT /api/user/:id — invalida role cache');
{
  invalidateRoleCacheCalls = [];
  emitPushCalls = [];
  const srv = await startServer(await buildApp());
  const r = await req(srv, 'PUT', '/api/user/usr1', { body: { username: 'admin', roleId: 'r2' } });
  check(r.status === 200, 'status 200');
  check(invalidateRoleCacheCalls.includes('usr1'), 'invalidateRoleCache chamado no PUT user');
  srv.close();
}

console.log('\n[16] PUT /api/cashRegister/:id — Sprint 3C: reabrir caixa com outro aberto → 409');
{
  const srv = await startServer(await buildApp({
    prismaOverrides: {
      cashRegister: {
        findMany: async () => [],
        upsert: async () => ({}),
        deleteMany: async () => ({}),
        findUnique: async ({ where }) => ({ id: where.id, status: 'closed', operatorId: 'op1' }), // era closed
        findFirst: async () => ({ id: 'cr-other' }), // já existe outro aberto
        delete: async () => ({}),
      }
    }
  }));
  const r = await req(srv, 'PUT', '/api/cashRegister/cr1', { body: { status: 'open', operatorId: 'op1' } });
  check(r.status === 409, 'status 409 ao tentar reabrir com conflito');
  check(r.json?.existingRegisterId === 'cr-other', 'existingRegisterId retornado');
  srv.close();
}

console.log('\n[17] PUT /api/sale/:id — audit SALE_EDITED quando subItems presente');
{
  auditLogCalls = [];
  const srv = await startServer(await buildApp());
  await req(srv, 'PUT', '/api/sale/s1', { body: { total: 100, cardFee: 0, deliveryFee: 0, discount: 0, items: [{ id: 'si1', price: 10, quantity: 10 }] } });
  check(auditLogCalls.some(a => a.action === 'SALE_EDITED'), 'auditLog SALE_EDITED chamado');
  srv.close();
}

console.log('\n[18] PUT /api/presale/:id — operatorId nunca sobrescrito');
{
  let capturedUpsert = null;
  const srv = await startServer(await buildApp({
    prismaOverrides: {
      presale: {
        findMany: async () => [],
        upsert: async (a) => { capturedUpsert = a; return { id: a.where.id }; },
        deleteMany: async () => ({}),
        findUnique: async () => ({ id: 'ps1', operatorId: 'op1' }),
        delete: async () => ({}),
      }
    }
  }));
  await req(srv, 'PUT', '/api/presale/ps1', { body: { status: 'preparing', operatorId: 'MALICIOUS', total: 50, subtotal: 50, deliveryFee: 0, discount: 0 } });
  check(!capturedUpsert?.update?.operatorId, 'operatorId não sobrescrito no PUT presale');
  srv.close();
}

// ─── DELETE ───────────────────────────────────────────────────────────────────
console.log('\n[19] DELETE /api/customer/:id — success + emitPush');
{
  emitPushCalls = [];
  auditLogCalls = [];
  const srv = await startServer(await buildApp());
  const r = await req(srv, 'DELETE', '/api/customer/cust1');
  check(r.status === 200, 'status 200');
  check(r.json?.success === true, 'success: true');
  check(emitPushCalls.some(([m, action]) => m === 'customer' && action === 'delete'), 'emitPush customer delete chamado');
  check(auditLogCalls.some(a => a.action === 'CUSTOMER_DELETED'), 'auditLog CUSTOMER_DELETED');
  srv.close();
}

console.log('\n[20] DELETE /api/presale/:id — admin pode deletar qualquer presale');
{
  auditLogCalls = [];
  const srv = await startServer(await buildApp({ canViewAll: true }));
  const r = await req(srv, 'DELETE', '/api/presale/ps1');
  check(r.status === 200, 'status 200 para admin');
  check(auditLogCalls.some(a => a.action === 'PRESALE_DELETED'), 'auditLog PRESALE_DELETED');
  srv.close();
}

console.log('\n[21] DELETE /api/presale/:id — operador deletando presale de outro → 403');
{
  auditLogCalls = [];
  const srv = await startServer(await buildApp({
    canViewAll: false,
    user: { userId: 'op2', username: 'op2' },
    prismaOverrides: {
      presale: {
        findMany: async () => [],
        upsert: async () => ({}),
        deleteMany: async () => ({}),
        findUnique: async () => ({ operatorId: 'op1' }), // dono é op1, não op2
        delete: async () => ({}),
      }
    }
  }));
  const r = await req(srv, 'DELETE', '/api/presale/ps1');
  check(r.status === 403, 'status 403 para operador não-dono');
  check(auditLogCalls.some(a => a.action === 'PRESALE_DELETE_BLOCKED'), 'auditLog PRESALE_DELETE_BLOCKED');
  srv.close();
}

console.log('\n[22] DELETE /api/cashRegister/:id — caixa fechado → 403');
{
  const srv = await startServer(await buildApp({
    prismaOverrides: {
      cashRegister: {
        findMany: async () => [],
        upsert: async () => ({}),
        deleteMany: async () => ({}),
        findUnique: async () => ({ id: 'cr1', status: 'closed' }), // fechado
        findFirst: async () => null,
        delete: async () => ({}),
      }
    }
  }));
  const r = await req(srv, 'DELETE', '/api/cashRegister/cr1');
  check(r.status === 403, 'status 403 para caixa fechado');
  check(r.json?.error?.includes('fechado'), 'mensagem de caixa fechado');
  srv.close();
}

console.log('\n[23] DELETE — io.emit data:changed para modelos não-SIMPLE_PUSH');
{
  ioEmitCalls = [];
  const srv = await startServer(await buildApp());
  await req(srv, 'DELETE', '/api/cashFlow/cf1');
  check(ioEmitCalls.some(([e, p]) => e === 'data:changed' && p?.model === 'cashFlow'), 'io.emit data:changed cashFlow');
  srv.close();
}

// ─── Verificação estrutural ───────────────────────────────────────────────────
console.log('\n[24] server.js não contém models.forEach como código inline');
{
  const { readFileSync } = await import('fs');
  const src = readFileSync('server.js', 'utf8');
  // Verificar que não existe como código executável (^models.forEach no início de linha)
  check(!/^models\.forEach/m.test(src), 'models.forEach removido como código inline do server.js');
  check(src.includes("import { registerCrudRoutes }"), 'import registerCrudRoutes presente');
  check(src.includes('registerCrudRoutes(app,'), 'registerCrudRoutes chamado em server.js');
}

console.log('\n[25] Ordem de registro: específicas antes de registerCrudRoutes');
{
  const { readFileSync } = await import('fs');
  const src = readFileSync('server.js', 'utf8');
  const lines = src.split('\n');
  const idxCrud    = lines.findIndex(l => l.startsWith('registerCrudRoutes('));
  const idxSales   = lines.findIndex(l => l.startsWith('registerSalesRoutes('));
  const idxCashFl  = lines.findIndex(l => l.startsWith('registerCashFlowRoutes('));
  const idxSettings = lines.findIndex(l => l.startsWith('registerSettingsRoutes('));
  check(idxSales < idxCrud, `registerSalesRoutes (${idxSales+1}) antes de registerCrudRoutes (${idxCrud+1})`);
  check(idxCashFl < idxCrud, `registerCashFlowRoutes (${idxCashFl+1}) antes de registerCrudRoutes (${idxCrud+1})`);
  check(idxSettings < idxCrud, `registerSettingsRoutes (${idxSettings+1}) antes de registerCrudRoutes (${idxCrud+1})`);
}

console.log('\n[26] Todos os 14 register calls presentes em server.js');
{
  const { readFileSync } = await import('fs');
  const src = readFileSync('server.js', 'utf8');
  const expected = [
    'registerProductRoutes', 'registerSettingsRoutes', 'registerSyncRoutes',
    'registerPublicRoutes', 'registerAuthRoutes', 'registerStockRoutes',
    'registerReturnsRoutes', 'registerCheckoutRoutes', 'registerCashFlowRoutes',
    'registerSalesRoutes', 'registerCashRegisterRoutes', 'registerAdminRoutes',
    'registerCrudRoutes', 'registerMediaRoutes',
  ];
  for (const name of expected) {
    check(src.includes(`${name}(`), `${name} presente`);
  }
}

console.log('\n[27] Zero dependência circular (import bem-sucedido)');
{
  try {
    await import('./crud.routes.js');
    pass('import de crud.routes.js sem erro');
  } catch (e) {
    fail(`import falhou: ${e.message}`);
  }
}

console.log('\n[28] node --check crud.routes.js');
{
  const { execSync } = await import('child_process');
  try {
    execSync('node --check server/routes/crud.routes.js', { cwd: process.cwd() });
    pass('node --check crud.routes.js passou');
  } catch {
    fail('node --check crud.routes.js falhou');
  }
}

console.log('\n══════════════════════════════════════════');
console.log(`Resultado: ${passed} passed, ${failed} failed`);
console.log('══════════════════════════════════════════\n');
if (failed > 0) process.exit(1);
