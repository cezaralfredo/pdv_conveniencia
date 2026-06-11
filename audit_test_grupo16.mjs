/**
 * Audit tests — Grupo 16: checkout.routes.js (POST /api/checkout)
 */
import express from 'express';
import { registerCheckoutRoutes } from './server/routes/checkout.routes.js';
import { activeSessions } from './server/middleware/session.js';

let passed = 0; let failed = 0;
function assert(label, cond, extra = '') {
  if (cond) { console.log(`  PASS: ${label}`); passed++; }
  else       { console.error(`  FAIL: ${label}${extra ? ' -> ' + extra : ''}`); failed++; }
}

const MOCK_SESSION_ID = 'sess_co_001';
activeSessions.set(MOCK_SESSION_ID, { userId: 'u1', username: 'admin', expiresAt: Date.now() + 3600000 });
const AUTH_HDR = { 'X-Session-Id': MOCK_SESSION_ID };

const VALID_PAYLOAD = {
  sale: {
    id: 'sale_test_001',
    total: 10.00,
    subtotal: 10.00,
    deliveryFee: 0,
    discount: 0,
    cardFee: 0,
    usedCredit: 0,
    paymentMethod: 'Dinheiro',
    items: [{ productId: 'p1', quantity: 1, price: 10.00 }],
  },
  stockChanges: [{ productId: 'p1', delta: 1 }],
  cashFlowEntries: [{ id: 'cf_001', type: 'in', amount: 10.00, description: 'Venda', paymentMethod: 'Dinheiro' }],
};

function buildPrisma(overrides = {}) {
  const txBase = () => ({
    product: {
      findUnique: async ({ where }) => ({ id: where.id, name: 'Produto Teste', stock: 10 }),
      findMany: async () => [{ id: 'p1', buyPrice: 5.00 }],
      update: async () => ({}),
    },
    sale: { upsert: async ({ create }) => ({ ...create }) },
    saleItem: { deleteMany: async () => ({}), createMany: async () => ({}) },
    cashFlow: { upsert: async () => ({}) },
    presale: { findUnique: async () => null, update: async () => ({}) },
    stockMovement: { create: async () => ({}) },
    ...overrides.tx,
  });

  return {
    user: {
      findUnique: async () => ({
        id: 'u1', username: 'admin', active: true, roleId: 'admin',
        role: { name: 'admin', permissions: ['pdv','caixa'] }
      })
    },
    session: { findUnique: async () => ({ userId: 'u1', username: 'admin', expiresAt: new Date(Date.now() + 3600000) }) },
    cashRegister: { findUnique: async () => ({ id: 'reg1', operatorId: 'u1', status: 'open' }), ...overrides.cashRegister },
    $transaction: async (fn, opts) => {
      if (typeof fn === 'function') return fn(txBase());
      return Promise.all(fn);
    },
    ...overrides,
  };
}

async function httpRequest(app, method, path, body, headers = {}) {
  const { default: http } = await import('http');
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      const bodyStr = body ? JSON.stringify(body) : null;
      const req = http.request({
        hostname: '127.0.0.1', port, path, method,
        headers: { 'Content-Type': 'application/json', ...headers,
          ...(bodyStr ? { 'Content-Length': Buffer.byteLength(bodyStr) } : {}) }
      }, res => {
        let data = '';
        res.on('data', d => data += d);
        res.on('end', () => {
          server.close();
          try { resolve({ status: res.statusCode, body: JSON.parse(data) }); }
          catch { resolve({ status: res.statusCode, body: data }); }
        });
      });
      if (bodyStr) req.write(bodyStr);
      req.end();
    });
  });
}

// ─── testes ───────────────────────────────────────────────────────────────────

console.log('\n[1] POST /api/checkout — com sessão válida → 200');
{
  const app = express(); app.use(express.json());
  registerCheckoutRoutes(app, { prisma: buildPrisma(), io: { emit: () => {} }, getSyncCache: () => null });
  const r = await httpRequest(app, 'POST', '/api/checkout', VALID_PAYLOAD, AUTH_HDR);
  assert('status 200', r.status === 200, r.status);
  assert('success: true', r.body?.success === true, JSON.stringify(r.body));
  assert('saleId retornado', typeof r.body?.saleId === 'string', r.body?.saleId);
}

console.log('\n[2] POST /api/checkout — sem sessão → 401');
{
  const app = express(); app.use(express.json());
  registerCheckoutRoutes(app, { prisma: buildPrisma(), io: { emit: () => {} }, getSyncCache: () => null });
  const r = await httpRequest(app, 'POST', '/api/checkout', VALID_PAYLOAD);
  assert('status 401', r.status === 401, r.status);
}

console.log('\n[3] POST /api/checkout — estoque insuficiente → 400');
{
  const prisma = buildPrisma({
    tx: { product: { findUnique: async () => ({ id: 'p1', name: 'Produto', stock: 0 }), update: async () => ({}), findMany: async () => [] } }
  });
  const app = express(); app.use(express.json());
  registerCheckoutRoutes(app, { prisma, io: { emit: () => {} }, getSyncCache: () => null });
  const r = await httpRequest(app, 'POST', '/api/checkout', VALID_PAYLOAD, AUTH_HDR);
  assert('status 400', r.status === 400, r.status);
  assert('mensagem estoque insuficiente', r.body?.error?.includes('Estoque insuficiente'), r.body?.error);
}

console.log('\n[4] POST /api/checkout — caixa não encontrado → 400');
{
  const prisma = buildPrisma({ cashRegister: { findUnique: async () => null } });
  const app = express(); app.use(express.json());
  registerCheckoutRoutes(app, { prisma, io: { emit: () => {} }, getSyncCache: () => null });
  const payload = { ...VALID_PAYLOAD, sale: { ...VALID_PAYLOAD.sale, registerId: 'reg_nao_existe' } };
  const r = await httpRequest(app, 'POST', '/api/checkout', payload, AUTH_HDR);
  assert('status 400', r.status === 400, r.status);
  assert('mensagem caixa não encontrado', r.body?.error?.includes('Caixa não encontrado'), r.body?.error);
}

console.log('\n[5] POST /api/checkout — operador tentando vender em caixa de outro → 403');
{
  const OP_SESSION = 'sess_op_checkout';
  activeSessions.set(OP_SESSION, { userId: 'u2', username: 'op2', expiresAt: Date.now() + 3600000 });
  const prisma = buildPrisma({
    user: { findUnique: async () => ({ id: 'u2', username: 'op2', active: true, roleId: 'op', role: { name: 'operador', permissions: ['pdv'] } }) },
    session: { findUnique: async () => ({ userId: 'u2', username: 'op2', expiresAt: new Date(Date.now() + 3600000) }) },
    cashRegister: { findUnique: async () => ({ id: 'reg1', operatorId: 'u99', status: 'open' }) },
  });
  const app = express(); app.use(express.json());
  registerCheckoutRoutes(app, { prisma, io: { emit: () => {} }, getSyncCache: () => null });
  const payload = { ...VALID_PAYLOAD, sale: { ...VALID_PAYLOAD.sale, registerId: 'reg1' } };
  const r = await httpRequest(app, 'POST', '/api/checkout', payload, { 'X-Session-Id': OP_SESSION });
  assert('status 403', r.status === 403, r.status);
  assert('mensagem caixa não pertence', r.body?.error?.includes('Caixa não pertence'), r.body?.error);
}

console.log('\n[6] POST /api/checkout — Sale criado com id correto');
{
  let upsertedId = null;
  const prisma = buildPrisma({
    tx: {
      sale: { upsert: async ({ create }) => { upsertedId = create.id; return create; } },
      saleItem: { deleteMany: async () => ({}), createMany: async () => ({}) },
      cashFlow: { upsert: async () => ({}) },
      product: { findUnique: async () => ({ id: 'p1', name: 'P', stock: 10 }), update: async () => ({}), findMany: async () => [{ id: 'p1', buyPrice: 5 }] },
      presale: { findUnique: async () => null },
      stockMovement: { create: async () => ({}) },
    }
  });
  const app = express(); app.use(express.json());
  registerCheckoutRoutes(app, { prisma, io: { emit: () => {} }, getSyncCache: () => null });
  await httpRequest(app, 'POST', '/api/checkout', VALID_PAYLOAD, AUTH_HDR);
  assert('Sale upserted com id correto', upsertedId === 'sale_test_001', upsertedId);
}

console.log('\n[7] POST /api/checkout — SaleItem criado');
{
  let saleItemCreated = false;
  const prisma = buildPrisma({
    tx: {
      sale: { upsert: async ({ create }) => create },
      saleItem: { deleteMany: async () => ({}), createMany: async () => { saleItemCreated = true; return {}; } },
      cashFlow: { upsert: async () => ({}) },
      product: { findUnique: async () => ({ id: 'p1', name: 'P', stock: 10 }), update: async () => ({}), findMany: async () => [{ id: 'p1', buyPrice: 5 }] },
      presale: { findUnique: async () => null },
      stockMovement: { create: async () => ({}) },
    }
  });
  const app = express(); app.use(express.json());
  registerCheckoutRoutes(app, { prisma, io: { emit: () => {} }, getSyncCache: () => null });
  await httpRequest(app, 'POST', '/api/checkout', VALID_PAYLOAD, AUTH_HDR);
  assert('SaleItem createMany chamado', saleItemCreated, saleItemCreated);
}

console.log('\n[8] POST /api/checkout — estoque decrementado');
{
  let decremented = false;
  const prisma = buildPrisma({
    tx: {
      product: {
        findUnique: async () => ({ id: 'p1', name: 'P', stock: 10 }),
        update: async ({ data }) => { if (data.stock?.decrement) decremented = true; return {}; },
        findMany: async () => [{ id: 'p1', buyPrice: 5 }],
      },
      sale: { upsert: async ({ create }) => create },
      saleItem: { deleteMany: async () => ({}), createMany: async () => ({}) },
      cashFlow: { upsert: async () => ({}) },
      presale: { findUnique: async () => null },
      stockMovement: { create: async () => ({}) },
    }
  });
  const app = express(); app.use(express.json());
  registerCheckoutRoutes(app, { prisma, io: { emit: () => {} }, getSyncCache: () => null });
  await httpRequest(app, 'POST', '/api/checkout', VALID_PAYLOAD, AUTH_HDR);
  assert('estoque decrementado no product.update', decremented, decremented);
}

console.log('\n[9] POST /api/checkout — CashFlow upserted');
{
  let cashFlowUpserted = false;
  const prisma = buildPrisma({
    tx: {
      product: { findUnique: async () => ({ id: 'p1', name: 'P', stock: 10 }), update: async () => ({}), findMany: async () => [{ id: 'p1', buyPrice: 5 }] },
      sale: { upsert: async ({ create }) => create },
      saleItem: { deleteMany: async () => ({}), createMany: async () => ({}) },
      cashFlow: { upsert: async () => { cashFlowUpserted = true; return {}; } },
      presale: { findUnique: async () => null },
      stockMovement: { create: async () => ({}) },
    }
  });
  const app = express(); app.use(express.json());
  registerCheckoutRoutes(app, { prisma, io: { emit: () => {} }, getSyncCache: () => null });
  await httpRequest(app, 'POST', '/api/checkout', VALID_PAYLOAD, AUTH_HDR);
  assert('cashFlow.upsert chamado', cashFlowUpserted, cashFlowUpserted);
}

console.log('\n[10] POST /api/checkout — io.emit chamado para sale, cashFlow e productStock');
{
  const emitted = [];
  const io = { emit: (ev, data) => emitted.push({ ev, model: data?.model }) };
  const app = express(); app.use(express.json());
  registerCheckoutRoutes(app, { prisma: buildPrisma(), io, getSyncCache: () => null });
  await httpRequest(app, 'POST', '/api/checkout', VALID_PAYLOAD, AUTH_HDR);
  assert("io.emit 'data:changed' sale", emitted.some(e => e.ev === 'data:changed' && e.model === 'sale'), JSON.stringify(emitted));
  assert("io.emit 'data:changed' cashFlow", emitted.some(e => e.ev === 'data:changed' && e.model === 'cashFlow'), JSON.stringify(emitted));
  assert("io.emit 'data:changed' productStock", emitted.some(e => e.ev === 'data:changed' && e.model === 'productStock'), JSON.stringify(emitted));
}

console.log('\n[11] POST /api/checkout — transação usa isolationLevel Serializable');
{
  let capturedOpts = null;
  const prisma = buildPrisma({});
  const origTx = prisma.$transaction.bind(prisma);
  prisma.$transaction = async (fn, opts) => { capturedOpts = opts; return origTx(fn, opts); };
  const app = express(); app.use(express.json());
  registerCheckoutRoutes(app, { prisma, io: { emit: () => {} }, getSyncCache: () => null });
  await httpRequest(app, 'POST', '/api/checkout', VALID_PAYLOAD, AUTH_HDR);
  assert('isolationLevel: Serializable', capturedOpts?.isolationLevel === 'Serializable', capturedOpts?.isolationLevel);
  assert('timeout: 15000', capturedOpts?.timeout === 15000, capturedOpts?.timeout);
}

console.log('\n[12] POST /api/checkout — payload inválido → 400');
{
  const app = express(); app.use(express.json());
  registerCheckoutRoutes(app, { prisma: buildPrisma(), io: { emit: () => {} }, getSyncCache: () => null });
  const r = await httpRequest(app, 'POST', '/api/checkout', { sale: {} }, AUTH_HDR);
  assert('status 400 para payload inválido', r.status === 400, r.status);
  assert('error presente', typeof r.body?.error === 'string', r.body?.error);
}

console.log('\n[13] Zero rotas /api/checkout inline em server.js');
{
  const { default: fs } = await import('fs');
  const content = fs.readFileSync('./server.js', 'utf8');
  const hasRoute = /app\.post\s*\(\s*['"`]\/api\/checkout/.test(content);
  assert('server.js sem POST /api/checkout inline', !hasRoute, hasRoute);
}

console.log('\n[14] Zero schemas Zod inline em server.js');
{
  const { default: fs } = await import('fs');
  const content = fs.readFileSync('./server.js', 'utf8');
  const hasSchema = /CheckoutSchema|StockChangeSchema|CashFlowEntrySchema/.test(content);
  assert('server.js sem schemas inline', !hasSchema, hasSchema);
}

console.log('\n[15] Zero dependência circular');
{
  assert('import bem-sucedido', typeof registerCheckoutRoutes === 'function');
}

console.log('\n══════════════════════════════════════════');
console.log(`Resultado: ${passed} passed, ${failed} failed`);
console.log('══════════════════════════════════════════\n');
if (failed > 0) process.exit(1);
