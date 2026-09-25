// Testes de integração — correções de segurança da auditoria geral (Postgres
// real, banco de teste). Cada teste usa um VENDEDOR de verdade (cargo sem
// 'configuracoes', sem admin/gerente) e prova que o servidor bloqueia o que
// antes só a tela escondia.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { io as ioClient } from 'socket.io-client';
import prisma from '../db/client.js';
import { createSession } from '../middleware/session.js';
import { hashPassword } from '../utils/crypto.js';
import { setupSocketEmitters } from '../socket.js';
import {
  api, startTestServer, stopTestServer, testId, pushedEvents,
  createTestProduct, cleanupProduct, cleanupSale, checkoutTestSale, withSettingsLock,
} from './_testHarness.js';

const MANAGER_PASSWORD = 'gerente-teste-4321';
let seller; // { id, username, sessionId }
let originalSettings = null;
let createdSettings = false;
const createdRoleId = testId('role');

const asSeller = (method, path, body) => api(method, path, body, { sessionId: seller.sessionId });

before(async () => {
  await startTestServer();

  originalSettings = await prisma.companySettings.findUnique({ where: { id: 'company' } });
  if (!originalSettings) {
    await prisma.companySettings.create({ data: { id: 'company', name: 'Empresa Teste' } });
    createdSettings = true;
  }
  await prisma.companySettings.update({ where: { id: 'company' }, data: { managerPassword: hashPassword(MANAGER_PASSWORD) } });

  await prisma.role.create({ data: { id: createdRoleId, name: `Vendedor Seg ${createdRoleId}`, permissions: ['pdv', 'pedidos', 'clientes'] } });
  const user = await prisma.user.create({
    data: { id: testId('user'), name: 'Vendedor Seg', username: testId('vend'), password: hashPassword('x'), roleId: createdRoleId },
  });
  seller = { id: user.id, username: user.username, sessionId: await createSession(user.id, user.username, '127.0.0.1') };
});

after(async () => {
  await prisma.user.deleteMany({ where: { id: seller.id } }).catch(() => {});
  await prisma.role.deleteMany({ where: { id: createdRoleId } }).catch(() => {});
  if (createdSettings) {
    await prisma.companySettings.delete({ where: { id: 'company' } }).catch(() => {});
  } else {
    await prisma.companySettings.update({
      where: { id: 'company' },
      data: {
        managerPassword: originalSettings.managerPassword,
        name: originalSettings.name,
        catalogOnline: originalSettings.catalogOnline,
      },
    }).catch(() => {});
  }
  await stopTestServer();
});

const approvalToken = async () => {
  const res = await asSeller('POST', '/api/manager-auth/verify-basic', { password: MANAGER_PASSWORD, actionLabel: 'Teste' });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.ok(res.json.approvalToken, 'a senha do gerente devolve um token de aprovação');
  return res.json.approvalToken;
};

// ── Escalada de privilégio pelo CRUD genérico ──────────────────────────────

test('vendedor NÃO consegue se promover a admin (PUT /api/user/:id)', async () => {
  const res = await asSeller('PUT', `/api/user/${seller.id}`, { name: 'Vendedor Seg', roleId: 'admin' });
  assert.equal(res.status, 403);
  const user = await prisma.user.findUnique({ where: { id: seller.id } });
  assert.equal(user.roleId, createdRoleId);
});

test('vendedor NÃO consegue apagar todos os cargos (POST /api/role/sync [])', async () => {
  const before = await prisma.role.count();
  const res = await asSeller('POST', '/api/role/sync', []);
  assert.equal(res.status, 403);
  assert.equal(await prisma.role.count(), before);
});

test('log de autorizações é imutável pela API — nem admin apaga', async () => {
  const log = await prisma.managerAuthLog.create({
    data: { id: testId('log'), action: 'Teste', details: '', location: 'Teste', status: 'approved', requesterName: 'x', authorizerName: 'y', method: 'unknown' },
  });
  try {
    assert.equal((await asSeller('DELETE', `/api/managerAuthLog/${log.id}`)).status, 403);
    assert.equal((await api('DELETE', `/api/managerAuthLog/${log.id}`)).status, 403);
    assert.ok(await prisma.managerAuthLog.findUnique({ where: { id: log.id } }));
  } finally {
    await prisma.managerAuthLog.delete({ where: { id: log.id } }).catch(() => {});
  }
});

test('integrações (chaves do iFood/Zé) não são lidas por vendedor', async () => {
  assert.equal((await asSeller('GET', '/api/integrations')).status, 403);
});

// ── Senha gerencial ─────────────────────────────────────────────────────────

test('senha gerencial nunca sai do servidor (GET /api/companySettings)', async () => {
  const res = await asSeller('GET', '/api/companySettings');
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.json) && res.json.length === 1);
  assert.equal('managerPassword' in res.json[0], false);
});

test('vendedor só abre/fecha a loja: não troca senha gerencial nem outros campos', () => withSettingsLock(async () => {
  const current = await prisma.companySettings.findUnique({ where: { id: 'company' } });
  const res = await asSeller('POST', '/api/companySettings/sync', {
    name: 'NOME HACKEADO', managerPassword: 'senha-do-vendedor', catalogOnline: !current.catalogOnline,
  });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  const after = await prisma.companySettings.findUnique({ where: { id: 'company' } });
  assert.equal(after.name, current.name, 'nome não muda');
  assert.equal(after.managerPassword, current.managerPassword, 'senha gerencial não muda');
  assert.equal(after.catalogOnline, !current.catalogOnline, 'abrir/fechar a loja continua permitido');
  assert.ok(!pushedEvents.some(e => e.model === 'companySettings' && 'managerPassword' in (e.record || {})), 'push sem a senha');
  await prisma.companySettings.update({ where: { id: 'company' }, data: { catalogOnline: current.catalogOnline } });
}));

test('admin troca a senha gerencial: gravada com hash e passa a valer', async () => {
  const res = await api('POST', '/api/companySettings/sync', { managerPassword: 'nova-senha-5678' });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  const stored = (await prisma.companySettings.findUnique({ where: { id: 'company' } })).managerPassword;
  assert.match(stored, /^scrypt\$[0-9a-f]+\$[0-9a-f]+$/, 'scrypt com sal, nunca em texto puro');
  const ok = await asSeller('POST', '/api/manager-auth/verify-basic', { password: 'nova-senha-5678' });
  assert.equal(ok.status, 200);
  // campo vazio = mantém a atual
  await api('POST', '/api/companySettings/sync', { managerPassword: '' });
  assert.equal((await prisma.companySettings.findUnique({ where: { id: 'company' } })).managerPassword, stored);
  await prisma.companySettings.update({ where: { id: 'company' }, data: { managerPassword: hashPassword(MANAGER_PASSWORD) } });
});

test('editar usuário não transmite o hash da senha pelo socket', async () => {
  const res = await api('PUT', `/api/user/${seller.id}`, { name: 'Vendedor Seg Editado', username: seller.username, roleId: createdRoleId });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  const push = [...pushedEvents].reverse().find(e => e.model === 'user' && e.record?.id === seller.id);
  assert.ok(push, 'houve push do usuário');
  assert.equal('password' in push.record, false);
});

// ── Backup ──────────────────────────────────────────────────────────────────

test('vendedor NÃO baixa o backup completo do banco', async () => {
  assert.equal((await asSeller('GET', '/api/backup')).status, 401);
});

// ── Venda fechada: aprovação do gerente conferida no servidor ──────────────

test('vendedor sem aprovação NÃO cancela venda; com a senha do gerente cancela; aprovação é de uso único', async () => {
  const product = await createTestProduct({ stock: 10 });
  const s1 = testId('sale');
  const s2 = testId('sale');
  try {
    await checkoutTestSale(s1, [{ productId: product.id, quantity: 1, price: 10 }]);
    await checkoutTestSale(s2, [{ productId: product.id, quantity: 1, price: 10 }]);

    const denied = await asSeller('POST', `/api/sales/${s1}/cancel`, {});
    assert.equal(denied.status, 403);
    assert.equal((await prisma.sale.findUnique({ where: { id: s1 } })).status, 'completed');

    const token = await approvalToken();
    const ok = await asSeller('POST', `/api/sales/${s1}/cancel`, { managerApprovalToken: token });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal((await prisma.sale.findUnique({ where: { id: s1 } })).status, 'cancelled');

    const reused = await asSeller('POST', `/api/sales/${s2}/cancel`, { managerApprovalToken: token });
    assert.equal(reused.status, 403, 'a mesma aprovação não cancela uma segunda venda');
  } finally {
    await cleanupSale(s1);
    await cleanupSale(s2);
    await cleanupProduct(product.id);
  }
});

test('vendedor sem aprovação NÃO edita venda (nem preço dos itens)', async () => {
  const product = await createTestProduct({ stock: 10 });
  const saleId = testId('sale');
  try {
    await checkoutTestSale(saleId, [{ productId: product.id, quantity: 2, price: 10 }]);
    const res = await asSeller('POST', `/api/sales/${saleId}/edit`, { items: [{ productId: product.id, quantity: 2, price: 0.01 }] });
    assert.equal(res.status, 403);
    const sale = await prisma.sale.findUnique({ where: { id: saleId } });
    assert.equal(sale.total, 20, 'venda intacta');
  } finally {
    await cleanupSale(saleId);
    await cleanupProduct(product.id);
  }
});

test('vendedor sem aprovação NÃO faz devolução nem troca', async () => {
  const product = await createTestProduct({ stock: 10 });
  const saleId = testId('sale');
  try {
    await checkoutTestSale(saleId, [{ productId: product.id, quantity: 2, price: 10 }]);
    const ret = await asSeller('POST', `/api/sales/${saleId}/return`, {
      id: testId('ret'), resolution: 'refund', refundMethod: 'Dinheiro', exchangeItems: [],
      returnItems: [{ productId: product.id, name: 'x', quantity: 1, price: 10 }],
    });
    assert.equal(ret.status, 403);
    const trade = await asSeller('POST', '/api/checkout/trade', {
      sale: { id: saleId, total: 10, items: [{ productId: product.id, quantity: 1, price: 10 }] }, stockChanges: [], cashFlowEntries: [],
    });
    assert.equal(trade.status, 403);
    assert.equal((await prisma.product.findUnique({ where: { id: product.id } })).stock, 8, 'estoque intacto');
  } finally {
    await cleanupSale(saleId);
    await cleanupProduct(product.id);
  }
});

// ── Socket: dados completos só para quem está logado ────────────────────────

test('socket: conexão sem login recebe só o aviso; conexão logada recebe o registro', async () => {
  const httpServer = createServer();
  const io = new Server(httpServer);
  const { emitPush } = setupSocketEmitters(io);
  await new Promise(r => httpServer.listen(0, r));
  const url = `http://127.0.0.1:${httpServer.address().port}`;
  const anon = ioClient(url, { transports: ['websocket'] });
  const logged = ioClient(url, { transports: ['websocket'], auth: { sessionId: seller.sessionId } });
  try {
    await Promise.all([anon, logged].map(s => new Promise(r => s.on('connect', r))));
    const anonEvents = [];
    const loggedEvents = [];
    anon.onAny((ev, payload) => anonEvents.push({ ev, payload }));
    logged.onAny((ev, payload) => loggedEvents.push({ ev, payload }));

    emitPush('product', 'update', { id: 'p1', name: 'Skol', buyPrice: 2.5 });
    await new Promise(r => setTimeout(r, 300));

    assert.ok(!anonEvents.some(e => e.ev === 'data:push'), 'sem login não recebe o registro (preço de custo etc.)');
    assert.ok(anonEvents.some(e => e.ev === 'data:changed' && e.payload?.model === 'product'), 'catálogo público ainda é avisado pra recarregar');
    assert.ok(loggedEvents.some(e => e.ev === 'data:push' && e.payload?.record?.id === 'p1'), 'terminal logado recebe o registro');
  } finally {
    anon.disconnect();
    logged.disconnect();
    io.close();
    await new Promise(r => httpServer.close(r));
  }
});
