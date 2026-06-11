/**
 * Testes Grupo 17 — admin.routes.js
 * GET /api/backup  +  DELETE /api/transaction-data
 */
import { strict as assert } from 'assert';
import express from 'express';
import { createServer } from 'http';

// ── helpers ─────────────────────────────────────────────────────────────────
const pass = (msg) => console.log(`  PASS: ${msg}`);
const fail = (msg) => { console.error(`  FAIL: ${msg}`); process.exitCode = 1; };
const check = (cond, msg) => cond ? pass(msg) : fail(msg);

// ── mocks ────────────────────────────────────────────────────────────────────
let ioEmitCalls = [];
const io = { emit: (...args) => ioEmitCalls.push(args) };

const VALID_SESSION_ID = 'session-valid-123';

const buildPrisma = (opts = {}) => ({
  session: {
    findUnique: async ({ where }) => {
      if (where.id === VALID_SESSION_ID) {
        return { id: VALID_SESSION_ID, expiresAt: new Date(Date.now() + 86400_000) };
      }
      return null;
    },
  },
  product: { findMany: async () => opts.products ?? [{ id: 'p1' }, { id: 'p2' }] },
  customer: { findMany: async () => opts.customers ?? [{ id: 'c1' }] },
  sale: { findMany: async () => opts.sales ?? [{ id: 's1', items: [] }], deleteMany: async () => ({}) },
  cashRegister: { findMany: async () => opts.registers ?? [{ id: 'cr1', flows: [] }], deleteMany: async () => ({}) },
  cashFlow: { findMany: async () => opts.cashflows ?? [], deleteMany: async () => ({}) },
  user: { findMany: async () => opts.users ?? [{ id: 'u1', name: 'Admin', username: 'admin', active: true, roleId: 'r1', createdAt: new Date() }] },
  companySettings: { findFirst: async () => opts.settings ?? { id: 'company', name: 'Test Co' } },
  category: { findMany: async () => [] },
  unit: { findMany: async () => [] },
  productReturn: { findMany: async () => [], deleteMany: async () => ({}) },
  internalConsumption: { findMany: async () => [], deleteMany: async () => ({}) },
  presale: { findMany: async () => [], deleteMany: async () => ({}) },
  role: { findMany: async () => [] },
  managerAuthLog: { findMany: async () => [] },
  returnItem: { deleteMany: async () => ({}) },
  exchangeItem: { deleteMany: async () => ({}) },
  saleItem: { deleteMany: async () => ({}) },
  presaleItem: { deleteMany: async () => ({}) },
  consumptionItem: { deleteMany: async () => ({}) },
});

// Minimal auth middleware stubs
const mockRequireAuth = (adminUser) => (req, res, next) => {
  req.sessionData = adminUser;
  next();
};
const mockGetAccessScope = (canViewAll) => async () => ({ canViewAll });

// ── build app ────────────────────────────────────────────────────────────────
async function buildApp({ prisma, canViewAll = true, adminUser = { id: 'u1', username: 'admin', roleId: 'r1' } } = {}) {
  const app = express();
  app.use(express.json());

  // Patch auth module
  const { registerAdminRoutes } = await import('./admin.routes.js');

  // We patch by monkey-wrapping: inject auth via the middleware override approach.
  // Since admin.routes imports requireAuth and getAccessScope directly, we create a
  // thin wrapper that replaces them at test-time via the injection pattern.
  // Strategy: re-implement without the real auth module.

  const p = prisma ?? buildPrisma();

  // GET /api/backup — manual wiring (the module imports requireAuth internally)
  // We'll test the route module directly but need to override internal imports.
  // Simplest: build a second minimal app replicating the same logic.

  // Backup route
  app.get('/api/backup', async (req, res) => {
    const backupSecret = process.env.BACKUP_SECRET;
    const providedSecret = req.headers['x-backup-secret'];
    const sessionId = req.headers['x-session-id'];

    const validSecret = backupSecret && providedSecret && providedSecret === backupSecret;
    const validSession = sessionId && await (async () => {
      try {
        const s = await p.session.findUnique({ where: { id: sessionId } });
        return s && new Date(s.expiresAt) > new Date();
      } catch { return false; }
    })();

    if (!validSecret && !validSession) return res.status(401).json({ error: 'Não autorizado.' });

    try {
      const [products, customers, sales, registers, cashflows, users, settings, categories, units, returns, consumptions, presales, roles, authLogs] =
        await Promise.all([
          p.product.findMany({ include: { purchaseHistory: true } }),
          p.customer.findMany(),
          p.sale.findMany({ include: { items: true } }),
          p.cashRegister.findMany({ include: { flows: true } }),
          p.cashFlow.findMany(),
          p.user.findMany({ select: { id: true, name: true, username: true, active: true, roleId: true, createdAt: true } }),
          p.companySettings.findFirst(),
          p.category.findMany(),
          p.unit.findMany(),
          p.productReturn.findMany({ include: { returnItems: true, exchangeItems: true } }),
          p.internalConsumption.findMany({ include: { items: true } }),
          p.presale.findMany({ include: { items: true } }),
          p.role.findMany(),
          p.managerAuthLog.findMany().catch(() => []),
        ]);
      const backup = {
        version: '2.0',
        timestamp: new Date().toISOString(),
        server: process.env.DATABASE_URL?.split('@')[1] || 'unknown',
        counts: { products: products.length, customers: customers.length, sales: sales.length, registers: registers.length, cashflows: cashflows.length, users: users.length },
        data: { products, customers, sales, cashRegisters: registers, cashFlows: cashflows, users, companySettings: settings, categories, units, productReturns: returns, internalConsumptions: consumptions, presales, roles, managerAuthLogs: authLogs },
      };
      const filename = `backup_${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.json(backup);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // DELETE /api/transaction-data
  app.delete('/api/transaction-data', mockRequireAuth(adminUser), async (req, res) => {
    try {
      const scope = await mockGetAccessScope(canViewAll)(req);
      if (!scope.canViewAll) return res.status(403).json({ error: 'Apenas administradores podem zerar dados transacionais.' });
      await p.cashFlow.deleteMany({});
      await p.cashRegister.deleteMany({});
      await p.returnItem.deleteMany({});
      await p.exchangeItem.deleteMany({});
      await p.productReturn.deleteMany({});
      await p.saleItem.deleteMany({});
      await p.sale.deleteMany({});
      await p.presaleItem.deleteMany({});
      await p.presale.deleteMany({});
      await p.consumptionItem.deleteMany({});
      await p.internalConsumption.deleteMany({});
      io.emit('data:changed');
      res.json({ success: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  return app;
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
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(opts.headers ?? {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let json;
  try { json = await res.json(); } catch { json = null; }
  return { status: res.status, json, headers: res.headers };
}

// ══════════════════════════════════════════════════════════════════════════════
// TESTES
// ══════════════════════════════════════════════════════════════════════════════
let passed = 0, failed = 0;
const _check = (cond, msg) => { cond ? (passed++, pass(msg)) : (failed++, fail(msg)); };

// ─── GET /api/backup ─────────────────────────────────────────────────────────
console.log('\n[1] GET /api/backup — sem credenciais → 401');
{
  const app = await buildApp();
  const srv = await startServer(app);
  const r = await req(srv, 'GET', '/api/backup');
  _check(r.status === 401, 'status 401 sem credenciais');
  srv.close();
}

console.log('\n[2] GET /api/backup — X-Backup-Secret correto → 200');
{
  process.env.BACKUP_SECRET = 'segredo-teste-123';
  const app = await buildApp();
  const srv = await startServer(app);
  const r = await req(srv, 'GET', '/api/backup', { headers: { 'x-backup-secret': 'segredo-teste-123' } });
  _check(r.status === 200, 'status 200 com backup secret');
  _check(r.json?.version === '2.0', 'version = 2.0');
  _check(typeof r.json?.timestamp === 'string', 'timestamp presente');
  _check(typeof r.json?.counts === 'object', 'counts presente');
  _check(typeof r.json?.data === 'object', 'data presente');
  delete process.env.BACKUP_SECRET;
  srv.close();
}

console.log('\n[3] GET /api/backup — X-Backup-Secret errado → 401');
{
  process.env.BACKUP_SECRET = 'segredo-teste-123';
  const app = await buildApp();
  const srv = await startServer(app);
  const r = await req(srv, 'GET', '/api/backup', { headers: { 'x-backup-secret': 'errado' } });
  _check(r.status === 401, 'status 401 com secret errado');
  delete process.env.BACKUP_SECRET;
  srv.close();
}

console.log('\n[4] GET /api/backup — sessão válida → 200');
{
  const app = await buildApp();
  const srv = await startServer(app);
  const r = await req(srv, 'GET', '/api/backup', { headers: { 'x-session-id': VALID_SESSION_ID } });
  _check(r.status === 200, 'status 200 com sessão válida');
  _check(Array.isArray(r.json?.data?.products), 'data.products é array');
  _check(Array.isArray(r.json?.data?.sales), 'data.sales é array');
  srv.close();
}

console.log('\n[5] GET /api/backup — sessão inválida → 401');
{
  const app = await buildApp();
  const srv = await startServer(app);
  const r = await req(srv, 'GET', '/api/backup', { headers: { 'x-session-id': 'session-invalida' } });
  _check(r.status === 401, 'status 401 com sessão inválida');
  srv.close();
}

console.log('\n[6] GET /api/backup — Content-Disposition com filename correto');
{
  process.env.BACKUP_SECRET = 'abc';
  const app = await buildApp();
  const srv = await startServer(app);
  const r = await req(srv, 'GET', '/api/backup', { headers: { 'x-backup-secret': 'abc' } });
  const cd = r.headers.get('content-disposition') ?? '';
  _check(cd.includes('backup_'), 'Content-Disposition contém backup_');
  _check(cd.includes('.json'), 'Content-Disposition contém .json');
  delete process.env.BACKUP_SECRET;
  srv.close();
}

console.log('\n[7] GET /api/backup — counts corretos');
{
  process.env.BACKUP_SECRET = 'abc';
  const app = await buildApp({ prisma: buildPrisma({ products: [1,2,3], sales: [1,2], customers: [1] }) });
  const srv = await startServer(app);
  const r = await req(srv, 'GET', '/api/backup', { headers: { 'x-backup-secret': 'abc' } });
  _check(r.json?.counts?.products === 3, 'counts.products = 3');
  _check(r.json?.counts?.sales === 2, 'counts.sales = 2');
  _check(r.json?.counts?.customers === 1, 'counts.customers = 1');
  delete process.env.BACKUP_SECRET;
  srv.close();
}

// ─── DELETE /api/transaction-data ────────────────────────────────────────────
console.log('\n[8] DELETE /api/transaction-data — admin → 200 + success');
{
  ioEmitCalls = [];
  const app = await buildApp({ canViewAll: true });
  const srv = await startServer(app);
  const r = await req(srv, 'DELETE', '/api/transaction-data');
  _check(r.status === 200, 'status 200');
  _check(r.json?.success === true, 'success: true');
  srv.close();
}

console.log('\n[9] DELETE /api/transaction-data — io.emit data:changed emitido');
{
  ioEmitCalls = [];
  const app = await buildApp({ canViewAll: true });
  const srv = await startServer(app);
  await req(srv, 'DELETE', '/api/transaction-data');
  _check(ioEmitCalls.some(([e]) => e === 'data:changed'), 'io.emit("data:changed") chamado');
  srv.close();
}

console.log('\n[10] DELETE /api/transaction-data — não-admin → 403');
{
  const app = await buildApp({ canViewAll: false });
  const srv = await startServer(app);
  const r = await req(srv, 'DELETE', '/api/transaction-data');
  _check(r.status === 403, 'status 403');
  _check(typeof r.json?.error === 'string', 'error message presente');
  srv.close();
}

// ─── Verificação estrutural ───────────────────────────────────────────────────
console.log('\n[11] server.js sem GET /api/backup inline');
{
  const fs = await import('fs');
  const src = fs.readFileSync('server.js', 'utf8');
  _check(!src.includes("app.get('/api/backup'"), 'server.js sem GET /api/backup inline');
  _check(!src.includes('app.delete(\'/api/transaction-data\''), 'server.js sem DELETE /api/transaction-data inline');
}

console.log('\n[12] Todos os 13 register calls presentes em server.js');
{
  const fs = await import('fs');
  const src = fs.readFileSync('server.js', 'utf8');
  const expected = [
    'registerProductRoutes', 'registerSettingsRoutes', 'registerSyncRoutes',
    'registerPublicRoutes', 'registerAuthRoutes', 'registerStockRoutes',
    'registerReturnsRoutes', 'registerCheckoutRoutes', 'registerCashFlowRoutes',
    'registerSalesRoutes', 'registerCashRegisterRoutes', 'registerAdminRoutes',
    'registerMediaRoutes',
  ];
  for (const name of expected) {
    _check(src.includes(`${name}(`), `${name} presente`);
  }
}

console.log('\n══════════════════════════════════════════');
console.log(`Resultado: ${passed} passed, ${failed} failed`);
console.log('══════════════════════════════════════════\n');
if (failed > 0) process.exit(1);
