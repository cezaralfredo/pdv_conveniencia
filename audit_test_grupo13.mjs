/**
 * Audit tests — Grupo 13: sync.routes.js
 */
import express from 'express';
import { registerSyncRoutes } from './server/routes/sync.routes.js';
import { activeSessions } from './server/middleware/session.js';

let passed = 0; let failed = 0;
function assert(label, cond, extra = '') {
  if (cond) { console.log(`  PASS: ${label}`); passed++; }
  else       { console.error(`  FAIL: ${label}${extra ? ' -> ' + extra : ''}`); failed++; }
}

const MOCK_SESSION_ID = 'sess_sync_001';
activeSessions.set(MOCK_SESSION_ID, { userId: 'u1', username: 'admin', expiresAt: Date.now() + 3600000 });

const AUTH_HDR = { 'X-Session-Id': MOCK_SESSION_ID };

function buildPrisma(overrides = {}) {
  return {
    user: { findUnique: async () => ({ id: 'u1', username: 'admin', active: true, roleId: 'admin', role: { name: 'admin', permissions: ['dashboard','pdv','produtos','vendas','caixa','estoque','relatorios','configuracoes'] } }), findMany: async () => [] },
    role: { findMany: async () => [] },
    product: { findMany: async () => [] },
    category: { findMany: async () => [] },
    unit: { findMany: async () => [] },
    customer: { findMany: async () => [] },
    companySettings: { findUnique: async () => ({ id: 'company', name: 'Teste', logoUrl: 'data:image/png;base64,aaa' }) },
    cashRegister: { findMany: async () => [] },
    sale: { findMany: async () => [] },
    presale: { findMany: async () => [] },
    cashFlow: { findMany: async () => [] },
    internalConsumption: { findMany: async () => [] },
    managerAuthLog: { findMany: async () => [] },
    productReturn: { findMany: async () => [] },
    session: { findUnique: async () => ({ userId: 'u1', username: 'admin', expiresAt: new Date(Date.now() + 3600000) }) },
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

function makeSyncDeps(prisma, cacheStore = {}) {
  return {
    prisma,
    getSyncCache: (key) => cacheStore[key] ?? null,
    setSyncCache: (key, val) => { cacheStore[key] = val; },
  };
}

// ─── testes ───────────────────────────────────────────────────────────────────

console.log('\n[1] GET /api/sync/fast — sem autenticação → 401');
{
  const app = express(); app.use(express.json());
  registerSyncRoutes(app, makeSyncDeps(buildPrisma()));
  const r = await httpRequest(app, 'GET', '/api/sync/fast', null);
  assert('status 401', r.status === 401, r.status);
}

console.log('\n[2] GET /api/sync/fast — com sessão → 200 com chaves esperadas');
{
  const app = express(); app.use(express.json());
  registerSyncRoutes(app, makeSyncDeps(buildPrisma()));
  const r = await httpRequest(app, 'GET', '/api/sync/fast', null, AUTH_HDR);
  assert('status 200', r.status === 200, r.status);
  assert('products presente', Array.isArray(r.body?.products), typeof r.body?.products);
  assert('customer presente', Array.isArray(r.body?.customer), typeof r.body?.customer);
  assert('cashRegister presente', Array.isArray(r.body?.cashRegister), typeof r.body?.cashRegister);
}

console.log('\n[3] GET /api/sync/fast — logoUrl removida de companySettings');
{
  const app = express(); app.use(express.json());
  registerSyncRoutes(app, makeSyncDeps(buildPrisma()));
  const r = await httpRequest(app, 'GET', '/api/sync/fast', null, AUTH_HDR);
  assert('status 200', r.status === 200, r.status);
  const cs = r.body?.companySettings?.[0];
  assert('logoUrl ausente do companySettings', cs !== undefined && !('logoUrl' in (cs ?? {})), JSON.stringify(cs));
}

console.log('\n[4] GET /api/sync/fast?light=1 — retorna apenas cashRegister');
{
  const app = express(); app.use(express.json());
  registerSyncRoutes(app, makeSyncDeps(buildPrisma()));
  const r = await httpRequest(app, 'GET', '/api/sync/fast?light=1', null, AUTH_HDR);
  assert('status 200', r.status === 200, r.status);
  assert('cashRegister presente', Array.isArray(r.body?.cashRegister), typeof r.body?.cashRegister);
  assert('products ausente no modo light', r.body?.products === undefined, typeof r.body?.products);
}

console.log('\n[5] GET /api/sync/fast — usa cache (fast_shared) na segunda chamada');
{
  let dbCalls = 0;
  const prisma = buildPrisma({ product: { findMany: async () => { dbCalls++; return []; } } });
  const cacheStore = {};
  const app = express(); app.use(express.json());
  registerSyncRoutes(app, makeSyncDeps(prisma, cacheStore));
  await httpRequest(app, 'GET', '/api/sync/fast', null, AUTH_HDR); // popula cache
  const callsAfterFirst = dbCalls;
  await httpRequest(app, 'GET', '/api/sync/fast', null, AUTH_HDR); // deve usar cache
  assert('DB chamado na primeira requisição', callsAfterFirst >= 1, callsAfterFirst);
  assert('DB NÃO chamado na segunda (cache hit)', dbCalls === callsAfterFirst, 'extra calls: ' + (dbCalls - callsAfterFirst));
}

console.log('\n[6] GET /api/company/logo — sem autenticação → 401');
{
  const app = express(); app.use(express.json());
  registerSyncRoutes(app, makeSyncDeps(buildPrisma()));
  const r = await httpRequest(app, 'GET', '/api/company/logo', null);
  assert('status 401', r.status === 401, r.status);
}

console.log('\n[7] GET /api/company/logo — com sessão → retorna logoUrl e Cache-Control');
{
  let capturedSelect = null;
  const prisma = buildPrisma({
    companySettings: { findUnique: async ({ select }) => { capturedSelect = select; return { logoUrl: 'data:image/png;base64,abc' }; } }
  });
  const app = express(); app.use(express.json());
  registerSyncRoutes(app, makeSyncDeps(prisma));
  const r = await httpRequest(app, 'GET', '/api/company/logo', null, AUTH_HDR);
  assert('status 200', r.status === 200, r.status);
  assert('logoUrl retornada', typeof r.body?.logoUrl === 'string', r.body?.logoUrl);
  assert('select: { logoUrl: true }', capturedSelect?.logoUrl === true, JSON.stringify(capturedSelect));
}

console.log('\n[8] GET /api/sync/all — sem autenticação → 401');
{
  const app = express(); app.use(express.json());
  registerSyncRoutes(app, makeSyncDeps(buildPrisma()));
  const r = await httpRequest(app, 'GET', '/api/sync/all', null);
  assert('status 401', r.status === 401, r.status);
}

console.log('\n[9] GET /api/sync/all — com sessão → payload completo, logoUrl removida');
{
  const app = express(); app.use(express.json());
  registerSyncRoutes(app, makeSyncDeps(buildPrisma()));
  const r = await httpRequest(app, 'GET', '/api/sync/all', null, AUTH_HDR);
  assert('status 200', r.status === 200, r.status);
  assert('products presente', Array.isArray(r.body?.products), typeof r.body?.products);
  assert('sale presente', Array.isArray(r.body?.sale), typeof r.body?.sale);
  assert('cashRegister presente', Array.isArray(r.body?.cashRegister), typeof r.body?.cashRegister);
  assert('cashFlow presente', Array.isArray(r.body?.cashFlow), typeof r.body?.cashFlow);
  assert('user presente', Array.isArray(r.body?.user), typeof r.body?.user);
  assert('role presente', Array.isArray(r.body?.role), typeof r.body?.role);
  const cs = r.body?.companySettings?.[0];
  assert('logoUrl removida de companySettings', cs !== undefined && !('logoUrl' in (cs ?? {})), JSON.stringify(cs));
}

console.log('\n[10] GET /api/sync/all — usa cache na segunda chamada');
{
  let dbCallCount = 0;
  const prisma = buildPrisma({ product: { findMany: async () => { dbCallCount++; return []; } } });
  const cacheStore = {};
  const app = express(); app.use(express.json());
  registerSyncRoutes(app, makeSyncDeps(prisma, cacheStore));
  await httpRequest(app, 'GET', '/api/sync/all', null, AUTH_HDR);
  const firstCount = dbCallCount;
  await httpRequest(app, 'GET', '/api/sync/all', null, AUTH_HDR);
  assert('DB chamado na primeira', firstCount >= 1, firstCount);
  assert('cache hit na segunda (sem DB extra)', dbCallCount === firstCount, 'extra calls: ' + (dbCallCount - firstCount));
}

console.log('\n[11] Zero rotas sync inline em server.js');
{
  const { default: fs } = await import('fs');
  const content = fs.readFileSync('./server.js', 'utf8');
  const hasSync = /app\.get\s*\(\s*['"`]\/api\/sync\/(fast|all)/.test(content);
  const hasLogo = /app\.get\s*\(\s*['"`]\/api\/company\/logo/.test(content);
  assert('server.js não tem /api/sync/fast ou /api/sync/all inline', !hasSync, hasSync);
  assert('server.js não tem /api/company/logo inline', !hasLogo, hasLogo);
}

console.log('\n[12] Zero dependência circular');
{
  assert('import bem-sucedido', typeof registerSyncRoutes === 'function');
}

console.log('\n══════════════════════════════════════════');
console.log(`Resultado: ${passed} passed, ${failed} failed`);
console.log('══════════════════════════════════════════\n');
if (failed > 0) process.exit(1);
