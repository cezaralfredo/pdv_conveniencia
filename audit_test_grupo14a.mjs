/**
 * Audit tests — Grupo 14A: sales.routes.js (DELETE /api/sale/:id)
 */
import express from 'express';
import { registerSalesRoutes } from './server/routes/sales.routes.js';
import { activeSessions } from './server/middleware/session.js';

let passed = 0; let failed = 0;
function assert(label, cond, extra = '') {
  if (cond) { console.log(`  PASS: ${label}`); passed++; }
  else       { console.error(`  FAIL: ${label}${extra ? ' -> ' + extra : ''}`); failed++; }
}

const MOCK_SESSION_ID = 'sess_sales_001';
activeSessions.set(MOCK_SESSION_ID, { userId: 'u1', username: 'admin', expiresAt: Date.now() + 3600000 });
const AUTH_HDR = { 'X-Session-Id': MOCK_SESSION_ID };

function buildPrisma(overrides = {}) {
  return {
    user: {
      findUnique: async () => ({
        id: 'u1', username: 'admin', active: true, roleId: 'admin',
        role: { name: 'admin', permissions: ['vendas','dashboard'] }
      })
    },
    session: { findUnique: async () => ({ userId: 'u1', username: 'admin', expiresAt: new Date(Date.now() + 3600000) }) },
    sale: {
      findUnique: async ({ where }) => ({ id: where.id, registerId: null, operatorId: 'u1', total: 100, items: [] }),
      delete: async () => ({}),
      ...overrides.sale,
    },
    saleItem: {
      findMany: async () => [],
      deleteMany: async () => ({}),
      ...overrides.saleItem,
    },
    cashRegister: {
      findUnique: async () => null,
      ...overrides.cashRegister,
    },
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

console.log('\n[1] DELETE /api/sale/:id — com sessão válida → 200');
{
  const app = express(); app.use(express.json());
  registerSalesRoutes(app, { prisma: buildPrisma(), io: { emit: () => {} } });
  const r = await httpRequest(app, 'DELETE', '/api/sale/sale1', null, AUTH_HDR);
  assert('status 200', r.status === 200, r.status);
  assert('success: true', r.body?.success === true, JSON.stringify(r.body));
}

console.log('\n[2] DELETE /api/sale/:id — sem sessão → 401');
{
  const app = express(); app.use(express.json());
  registerSalesRoutes(app, { prisma: buildPrisma(), io: { emit: () => {} } });
  const r = await httpRequest(app, 'DELETE', '/api/sale/sale1', null);
  assert('status 401', r.status === 401, r.status);
}

console.log('\n[3] DELETE — venda não encontrada → 404');
{
  const app = express(); app.use(express.json());
  const prisma = buildPrisma({ sale: { findUnique: async () => null, delete: async () => ({}) } });
  registerSalesRoutes(app, { prisma, io: { emit: () => {} } });
  const r = await httpRequest(app, 'DELETE', '/api/sale/inexistente', null, AUTH_HDR);
  assert('status 404', r.status === 404, r.status);
}

console.log('\n[4] DELETE — registro correto removido (id passado ao prisma)');
{
  let deletedId = null;
  const prisma = buildPrisma({
    sale: {
      findUnique: async ({ where }) => ({ id: where.id, registerId: null, operatorId: 'u1' }),
      delete: async ({ where }) => { deletedId = where.id; return {}; },
    }
  });
  const app = express(); app.use(express.json());
  registerSalesRoutes(app, { prisma, io: { emit: () => {} } });
  await httpRequest(app, 'DELETE', '/api/sale/sale_xyz', null, AUTH_HDR);
  assert('id correto deletado', deletedId === 'sale_xyz', deletedId);
}

console.log('\n[5] DELETE — io.emit chamado com { model: "sale" }');
{
  let ioEvent = null; let ioModel = null;
  const io = { emit: (ev, data) => { ioEvent = ev; ioModel = data?.model; } };
  const app = express(); app.use(express.json());
  registerSalesRoutes(app, { prisma: buildPrisma(), io });
  await httpRequest(app, 'DELETE', '/api/sale/sale1', null, AUTH_HDR);
  assert("io.emit 'data:changed'", ioEvent === 'data:changed', ioEvent);
  assert("model = 'sale'", ioModel === 'sale', ioModel);
}

console.log('\n[6] DELETE — caixa fechado → 403');
{
  const prisma = buildPrisma({
    sale: {
      findUnique: async ({ where }) => ({ id: where.id, registerId: 'reg1', operatorId: 'u1' }),
      delete: async () => ({})
    },
    cashRegister: { findUnique: async () => ({ id: 'reg1', status: 'closed' }) }
  });
  const app = express(); app.use(express.json());
  registerSalesRoutes(app, { prisma, io: { emit: () => {} } });
  const r = await httpRequest(app, 'DELETE', '/api/sale/sale1', null, AUTH_HDR);
  assert('status 403 para caixa fechado', r.status === 403, r.status);
  assert('mensagem de erro presente', typeof r.body?.error === 'string', r.body?.error);
}

console.log('\n[7] Zero rotas /api/sale/:id inline em server.js');
{
  const { default: fs } = await import('fs');
  const content = fs.readFileSync('./server.js', 'utf8');
  const hasRoute = /app\.delete\s*\(\s*['"`]\/api\/sale\/:id/.test(content);
  assert('server.js não tem DELETE /api/sale/:id inline', !hasRoute, hasRoute);
}

console.log('\n[8] Zero dependência circular');
{
  assert('import bem-sucedido', typeof registerSalesRoutes === 'function');
}

console.log('\n══════════════════════════════════════════');
console.log(`Resultado: ${passed} passed, ${failed} failed`);
console.log('══════════════════════════════════════════\n');
if (failed > 0) process.exit(1);
