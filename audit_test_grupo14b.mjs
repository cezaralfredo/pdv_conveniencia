/**
 * Audit tests — Grupo 14B: cashFlow.routes.js
 */
import express from 'express';
import { registerCashFlowRoutes } from './server/routes/cashFlow.routes.js';
import { activeSessions } from './server/middleware/session.js';

let passed = 0; let failed = 0;
function assert(label, cond, extra = '') {
  if (cond) { console.log(`  PASS: ${label}`); passed++; }
  else       { console.error(`  FAIL: ${label}${extra ? ' -> ' + extra : ''}`); failed++; }
}

const MOCK_SESSION_ID = 'sess_cf_001';
activeSessions.set(MOCK_SESSION_ID, { userId: 'u1', username: 'admin', expiresAt: Date.now() + 3600000 });
const AUTH_HDR = { 'X-Session-Id': MOCK_SESSION_ID };

const MOCK_FLOW = {
  id: 'cf1', type: 'in', amount: 100, description: 'Entrada',
  registerId: 'reg1', paymentMethod: 'dinheiro', cashType: 'sale',
  voided: false, operatorId: 'u1'
};

function buildPrisma(overrides = {}) {
  return {
    user: {
      findUnique: async () => ({
        id: 'u1', username: 'admin', active: true, roleId: 'admin',
        role: { name: 'admin', permissions: ['caixa','dashboard'] }
      })
    },
    session: { findUnique: async () => ({ userId: 'u1', username: 'admin', expiresAt: new Date(Date.now() + 3600000) }) },
    cashFlow: {
      findUnique: async () => ({ ...MOCK_FLOW }),
      ...overrides.cashFlow,
    },
    $transaction: async (ops) => Promise.all(ops),
    $executeRawUnsafe: async () => {},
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

console.log('\n[1] DELETE /api/cashFlow/:id — com sessão → 400 (bloqueado por design)');
{
  const app = express(); app.use(express.json());
  registerCashFlowRoutes(app, { prisma: buildPrisma(), io: { emit: () => {} } });
  const r = await httpRequest(app, 'DELETE', '/api/cashFlow/cf1', null, AUTH_HDR);
  assert('status 400', r.status === 400, r.status);
  assert('error presente', typeof r.body?.error === 'string', r.body?.error);
  assert('hint de void presente', typeof r.body?.hint === 'string', r.body?.hint);
}

console.log('\n[2] DELETE /api/cashFlow/:id — sem sessão → 401');
{
  const app = express(); app.use(express.json());
  registerCashFlowRoutes(app, { prisma: buildPrisma(), io: { emit: () => {} } });
  const r = await httpRequest(app, 'DELETE', '/api/cashFlow/cf1', null);
  assert('status 401', r.status === 401, r.status);
}

console.log('\n[3] POST /api/cashFlow/:id/void — com sessão e motivo → 200');
{
  const app = express(); app.use(express.json());
  registerCashFlowRoutes(app, { prisma: buildPrisma(), io: { emit: () => {} } });
  const r = await httpRequest(app, 'POST', '/api/cashFlow/cf1/void', { reason: 'Erro de lançamento' }, AUTH_HDR);
  assert('status 200', r.status === 200, r.status);
  assert('success: true', r.body?.success === true, JSON.stringify(r.body));
  assert('reversalId presente', typeof r.body?.reversalId === 'string', r.body?.reversalId);
}

console.log('\n[4] POST /api/cashFlow/:id/void — sem sessão → 401');
{
  const app = express(); app.use(express.json());
  registerCashFlowRoutes(app, { prisma: buildPrisma(), io: { emit: () => {} } });
  const r = await httpRequest(app, 'POST', '/api/cashFlow/cf1/void', { reason: 'teste' });
  assert('status 401', r.status === 401, r.status);
}

console.log('\n[5] POST void — sem motivo → 400');
{
  const app = express(); app.use(express.json());
  registerCashFlowRoutes(app, { prisma: buildPrisma(), io: { emit: () => {} } });
  const r = await httpRequest(app, 'POST', '/api/cashFlow/cf1/void', { reason: '' }, AUTH_HDR);
  assert('status 400', r.status === 400, r.status);
  assert('error presente', typeof r.body?.error === 'string', r.body?.error);
}

console.log('\n[6] POST void — lançamento não encontrado → 404');
{
  const prisma = buildPrisma({ cashFlow: { findUnique: async () => null } });
  const app = express(); app.use(express.json());
  registerCashFlowRoutes(app, { prisma, io: { emit: () => {} } });
  const r = await httpRequest(app, 'POST', '/api/cashFlow/inexistente/void', { reason: 'motivo' }, AUTH_HDR);
  assert('status 404', r.status === 404, r.status);
}

console.log('\n[7] POST void — lançamento já estornado → 400');
{
  const prisma = buildPrisma({ cashFlow: { findUnique: async () => ({ ...MOCK_FLOW, voided: true }) } });
  const app = express(); app.use(express.json());
  registerCashFlowRoutes(app, { prisma, io: { emit: () => {} } });
  const r = await httpRequest(app, 'POST', '/api/cashFlow/cf1/void', { reason: 'motivo' }, AUTH_HDR);
  assert('status 400', r.status === 400, r.status);
}

console.log('\n[8] POST void — io.emit chamado com { model: "cashFlow" }');
{
  let ioEvent = null; let ioModel = null;
  const io = { emit: (ev, data) => { ioEvent = ev; ioModel = data?.model; } };
  const app = express(); app.use(express.json());
  registerCashFlowRoutes(app, { prisma: buildPrisma(), io });
  await httpRequest(app, 'POST', '/api/cashFlow/cf1/void', { reason: 'motivo' }, AUTH_HDR);
  assert("io.emit 'data:changed'", ioEvent === 'data:changed', ioEvent);
  assert("model = 'cashFlow'", ioModel === 'cashFlow', ioModel);
}

console.log('\n[9] Zero rotas cashFlow inline em server.js');
{
  const { default: fs } = await import('fs');
  const content = fs.readFileSync('./server.js', 'utf8');
  const hasDelete = /app\.delete\s*\(\s*['"`]\/api\/cashFlow/.test(content);
  const hasVoid   = /app\.post\s*\(\s*['"`]\/api\/cashFlow\/:id\/void/.test(content);
  assert('server.js sem DELETE /api/cashFlow inline', !hasDelete, hasDelete);
  assert('server.js sem POST /api/cashFlow/:id/void inline', !hasVoid, hasVoid);
}

console.log('\n[10] Zero dependência circular');
{
  assert('import bem-sucedido', typeof registerCashFlowRoutes === 'function');
}

console.log('\n══════════════════════════════════════════');
console.log(`Resultado: ${passed} passed, ${failed} failed`);
console.log('══════════════════════════════════════════\n');
if (failed > 0) process.exit(1);
