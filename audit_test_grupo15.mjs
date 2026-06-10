/**
 * Audit tests — Grupo 15: cashRegister.routes.js (POST /api/cashRegister/:id/close)
 */
import express from 'express';
import { registerCashRegisterRoutes } from './server/routes/cashRegister.routes.js';
import { activeSessions } from './server/middleware/session.js';

let passed = 0; let failed = 0;
function assert(label, cond, extra = '') {
  if (cond) { console.log(`  PASS: ${label}`); passed++; }
  else       { console.error(`  FAIL: ${label}${extra ? ' -> ' + extra : ''}`); failed++; }
}

const MOCK_SESSION_ID = 'sess_cr_001';
activeSessions.set(MOCK_SESSION_ID, { userId: 'u1', username: 'admin', expiresAt: Date.now() + 3600000 });
const AUTH_HDR = { 'X-Session-Id': MOCK_SESSION_ID };

const OPEN_REGISTER = { id: 'reg1', status: 'open', operatorId: 'u1', openingBalance: 100 };
const CLOSED_REGISTER = { id: 'reg2', status: 'closed', operatorId: 'u1', openingBalance: 100 };

function buildPrisma(overrides = {}) {
  return {
    user: {
      findUnique: async () => ({
        id: 'u1', username: 'admin', active: true, roleId: 'admin',
        role: { name: 'admin', permissions: ['caixa','dashboard'] }
      })
    },
    session: { findUnique: async () => ({ userId: 'u1', username: 'admin', expiresAt: new Date(Date.now() + 3600000) }) },
    cashRegister: {
      findUnique: async ({ where }) => {
        if (overrides.cashRegister?.findUnique) return overrides.cashRegister.findUnique({ where });
        return { ...OPEN_REGISTER, id: where.id };
      },
      update: async ({ where, data }) => ({ id: where.id, ...data, status: 'closed' }),
    },
    sale: { findMany: async () => [] },
    cashFlow: { findMany: async () => [] },
    product: { findMany: async () => [] },
    $transaction: async (fn) => {
      if (typeof fn === 'function') {
        const tx = {
          cashRegister: {
            findUnique: async ({ where, select }) => {
              if (overrides.txFindUnique) return overrides.txFindUnique({ where, select });
              return { status: 'open' };
            },
            update: async ({ where, data }) => ({ id: where.id, ...data, status: 'closed' }),
          }
        };
        return fn(tx);
      }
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

console.log('\n[1] POST /api/cashRegister/:id/close — com sessão válida → 200');
{
  const app = express(); app.use(express.json());
  registerCashRegisterRoutes(app, { prisma: buildPrisma(), io: { emit: () => {} } });
  const r = await httpRequest(app, 'POST', '/api/cashRegister/reg1/close', {}, AUTH_HDR);
  assert('status 200', r.status === 200, r.status);
  assert('success: true', r.body?.success === true, JSON.stringify(r.body));
  assert('closingSnapshot presente', typeof r.body?.closingSnapshot === 'object', typeof r.body?.closingSnapshot);
  assert('register presente', typeof r.body?.register === 'object', typeof r.body?.register);
}

console.log('\n[2] POST /api/cashRegister/:id/close — sem sessão → 401');
{
  const app = express(); app.use(express.json());
  registerCashRegisterRoutes(app, { prisma: buildPrisma(), io: { emit: () => {} } });
  const r = await httpRequest(app, 'POST', '/api/cashRegister/reg1/close', {});
  assert('status 401', r.status === 401, r.status);
}

console.log('\n[3] POST close — caixa inexistente → 404');
{
  const prisma = buildPrisma({
    cashRegister: { findUnique: async () => null }
  });
  const app = express(); app.use(express.json());
  registerCashRegisterRoutes(app, { prisma, io: { emit: () => {} } });
  const r = await httpRequest(app, 'POST', '/api/cashRegister/nao_existe/close', {}, AUTH_HDR);
  assert('status 404', r.status === 404, r.status);
}

console.log('\n[4] POST close — caixa já fechado (pré-check) → 409');
{
  const prisma = buildPrisma({
    cashRegister: { findUnique: async () => ({ ...CLOSED_REGISTER }) }
  });
  const app = express(); app.use(express.json());
  registerCashRegisterRoutes(app, { prisma, io: { emit: () => {} } });
  const r = await httpRequest(app, 'POST', '/api/cashRegister/reg2/close', {}, AUTH_HDR);
  assert('status 409', r.status === 409, r.status);
  assert('code ALREADY_CLOSED', r.body?.code === 'ALREADY_CLOSED', r.body?.code);
}

console.log('\n[5] POST close — caixa já fechado dentro da transação → 409');
{
  const prisma = buildPrisma({
    txFindUnique: async () => ({ status: 'closed' }),
  });
  const app = express(); app.use(express.json());
  registerCashRegisterRoutes(app, { prisma, io: { emit: () => {} } });
  const r = await httpRequest(app, 'POST', '/api/cashRegister/reg1/close', {}, AUTH_HDR);
  assert('status 409', r.status === 409, r.status);
  assert('code ALREADY_CLOSED', r.body?.code === 'ALREADY_CLOSED', r.body?.code);
}

console.log('\n[6] POST close — operador sem permissão → 403');
{
  const OTHER_SESSION = 'sess_op_002';
  activeSessions.set(OTHER_SESSION, { userId: 'u2', username: 'operador', expiresAt: Date.now() + 3600000 });
  const prisma = buildPrisma({
    user: { findUnique: async () => ({
      id: 'u2', username: 'operador', active: true, roleId: 'op',
      role: { name: 'operador', permissions: ['caixa'] }
    })},
    session: { findUnique: async () => ({ userId: 'u2', username: 'operador', expiresAt: new Date(Date.now() + 3600000) }) },
    cashRegister: { findUnique: async () => ({ ...OPEN_REGISTER, operatorId: 'u99' }) },
  });
  const app = express(); app.use(express.json());
  registerCashRegisterRoutes(app, { prisma, io: { emit: () => {} } });
  const r = await httpRequest(app, 'POST', '/api/cashRegister/reg1/close', {}, { 'X-Session-Id': OTHER_SESSION });
  assert('status 403', r.status === 403, r.status);
}

console.log('\n[7] POST close — closingSnapshot contém byPaymentMethod e campos obrigatórios');
{
  const app = express(); app.use(express.json());
  registerCashRegisterRoutes(app, { prisma: buildPrisma(), io: { emit: () => {} } });
  const r = await httpRequest(app, 'POST', '/api/cashRegister/reg1/close', {}, AUTH_HDR);
  const snap = r.body?.closingSnapshot;
  assert('byPaymentMethod presente', typeof snap?.byPaymentMethod === 'object', typeof snap?.byPaymentMethod);
  assert('totalIn presente', typeof snap?.totalIn === 'number', typeof snap?.totalIn);
  assert('totalOut presente', typeof snap?.totalOut === 'number', typeof snap?.totalOut);
  assert('recalculatedFromDB: true', snap?.recalculatedFromDB === true, snap?.recalculatedFromDB);
}

console.log('\n[8] POST close — io.emit chamado com { model: "cashRegister" }');
{
  let ioEvent = null; let ioModel = null;
  const io = { emit: (ev, data) => { ioEvent = ev; ioModel = data?.model; } };
  const app = express(); app.use(express.json());
  registerCashRegisterRoutes(app, { prisma: buildPrisma(), io });
  await httpRequest(app, 'POST', '/api/cashRegister/reg1/close', {}, AUTH_HDR);
  assert("io.emit 'data:changed'", ioEvent === 'data:changed', ioEvent);
  assert("model = 'cashRegister'", ioModel === 'cashRegister', ioModel);
}

console.log('\n[9] Zero rotas cashRegister/close inline em server.js');
{
  const { default: fs } = await import('fs');
  const content = fs.readFileSync('./server.js', 'utf8');
  const hasRoute = /app\.post\s*\(\s*['"`]\/api\/cashRegister\/:id\/close/.test(content);
  assert('server.js sem POST /api/cashRegister/:id/close inline', !hasRoute, hasRoute);
}

console.log('\n[10] Zero dependência circular');
{
  assert('import bem-sucedido', typeof registerCashRegisterRoutes === 'function');
}

console.log('\n══════════════════════════════════════════');
console.log(`Resultado: ${passed} passed, ${failed} failed`);
console.log('══════════════════════════════════════════\n');
if (failed > 0) process.exit(1);
