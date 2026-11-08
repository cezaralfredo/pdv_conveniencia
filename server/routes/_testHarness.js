// Harness compartilhado para os testes de integração de estoque (F1, F3, F5,
// F6 — auditoria de estoque). Diferente de crud.routes.test.mjs (que usa um
// Prisma MOCKADO), aqui usamos um Postgres REAL (DATABASE_URL do ambiente) e
// as rotas REAIS (checkout.routes.js, stock.routes.js), montadas num servidor
// Express de verdade — é a única forma de comprovar idempotência e
// concorrência sob o isolamento Serializable de verdade do Postgres, não
// apenas a ordem de chamadas de um mock.
//
// NUNCA aponte DATABASE_URL para o banco de produção ao rodar estes testes —
// eles criam e apagam Product/Sale/StockMovement/etc. livremente.
import express from 'express';
import fs from 'fs';
import path from 'path';
import prisma from '../db/client.js';
import { createSession } from '../middleware/session.js';
import { registerCheckoutRoutes } from './checkout.routes.js';
import { registerStockRoutes } from './stock.routes.js';
import { registerProductRoutes } from './products.routes.js';
import { registerCrudRoutes } from './crud.routes.js';
import { registerReturnsRoutes } from './returns.routes.js';
import { registerEmployeeRoutes } from './employees.routes.js';
import { registerSettingsRoutes } from './settings.routes.js';
import { registerManagerAuthRoutes } from './managerAuth.routes.js';
import { registerAdminRoutes } from './admin.routes.js';
import { registerCashFlowRoutes } from './cashFlow.routes.js';
import { registerAuthRoutes } from './auth.routes.js';
import { registerPublicRoutes } from './public.routes.js';
import { registerMediaRoutes } from './media.routes.js';
import { registerPixRoutes } from './pix.routes.js';
import { registerCashRegisterRoutes } from './cashRegister.routes.js';
import { auditLog } from '../services/audit.js';

// Tudo que as rotas mandariam por data:push — pra conferir que nenhum envio
// leva senha (hash de usuário ou senha gerencial).
export const pushedEvents = [];

let cached = null;

// Os arquivos de teste rodam em paralelo (processos separados) e alguns mexem
// na MESMA linha de CompanySettings (ex.: catalogOnline). Trava de transação
// do Postgres = mutex entre processos enquanto `fn` roda.
export const withSettingsLock = (fn) => prisma.$transaction(async (tx) => {
  await tx.$queryRawUnsafe('SELECT pg_advisory_xact_lock(7361001)::text');
  return fn();
}, { timeout: 60_000, maxWait: 60_000 });

export async function startTestServer() {
  if (cached) return cached;

  const app = express();
  app.use(express.json({ limit: '20mb' }));
  const uploadsDir = path.resolve('uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  const io = { emit: () => {} };
  const getSyncCache = () => null; // não exercita o cache fast_shared nos testes
  const emitPush = (model, action, record) => { pushedEvents.push({ model, action, record }); };
  const emitPushNoInvalidate = emitPush;

  // Mesma ordem do server.js: rotas dedicadas ANTES do CRUD genérico.
  registerSettingsRoutes(app, { prisma, emitPush, io });
  registerManagerAuthRoutes(app, { prisma });
  registerAdminRoutes(app, { prisma, io });
  registerCashFlowRoutes(app, { prisma, io });
  registerAuthRoutes(app, { prisma, auditLog });
  registerPublicRoutes(app, { prisma, io, getSyncCache, setSyncCache: () => {} });
  registerCheckoutRoutes(app, { prisma, io, getSyncCache });
  registerStockRoutes(app, { prisma, io, getSyncCache });
  registerProductRoutes(app, { prisma, emitPush, emitPushNoInvalidate, io });
  registerCrudRoutes(app, { prisma, io, emitPush }); // usado pelo teste de F8 (DELETE /api/sale/:id)
  registerReturnsRoutes(app, { prisma, io });
  registerEmployeeRoutes(app, { prisma, io });
  registerMediaRoutes(app, { prisma, uploadsDir });
  registerPixRoutes(app, { prisma, io });
  registerCashRegisterRoutes(app, { prisma, io }); // fechamento (teste do sinal de pedido)

  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const role = await prisma.role.upsert({
    where: { id: 'test-role-stock-audit' },
    update: {},
    create: { id: 'test-role-stock-audit', name: 'Admin Teste Estoque', permissions: ['editar_produto'] },
  });
  const user = await prisma.user.upsert({
    where: { id: 'test-user-stock-audit' },
    update: {},
    create: { id: 'test-user-stock-audit', name: 'Teste Estoque', username: 'teste.estoque', password: 'x', roleId: role.id },
  });
  const sessionId = await createSession(user.id, user.username, '127.0.0.1');

  cached = { server, baseUrl, sessionId, userId: user.id };
  return cached;
}

export async function stopTestServer() {
  if (!cached) return;
  await new Promise((resolve) => cached.server.close(resolve));
  await prisma.$disconnect();
  cached = null;
}

export async function api(method, path, body, { sessionId: overrideSessionId } = {}) {
  const { baseUrl, sessionId } = await startTestServer();
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Session-Id': overrideSessionId || sessionId },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, json };
}

let seq = 0;
export const testId = (prefix) => `${prefix}_${Date.now().toString(36)}_${(seq++).toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

export async function createTestProduct(overrides = {}) {
  const id = overrides.id || testId('prod');
  return prisma.product.create({
    data: {
      id,
      name: overrides.name || 'Produto Teste Estoque',
      sellPrice: 10,
      buyPrice: 5,
      stock: 10,
      ...overrides,
      id,
    },
  });
}

export async function getProductStock(id) {
  const p = await prisma.product.findUnique({ where: { id }, select: { stock: true } });
  return p?.stock;
}

export async function countStockMovements(where) {
  return prisma.stockMovement.count({ where });
}

// Limpeza best-effort de uma venda de teste e seus efeitos (idempotente).
export async function cleanupSale(saleId) {
  await prisma.saleItem.deleteMany({ where: { saleId } }).catch(() => {});
  await prisma.sale.delete({ where: { id: saleId } }).catch(() => {});
}

export async function cleanupProduct(productId) {
  await prisma.stockMovement.deleteMany({ where: { productId } }).catch(() => {});
  await prisma.kitItem.deleteMany({ where: { OR: [{ kitProductId: productId }, { componentProductId: productId }] } }).catch(() => {});
  await prisma.product.delete({ where: { id: productId } }).catch(() => {});
}

// F14 — cria um produto-kit já com a receita (componentes reais) persistida
// em KitItem, exatamente como products.routes.js agora grava.
export async function createKitProduct(components, overrides = {}) {
  const id = overrides.id || testId('kit');
  await prisma.product.create({
    data: {
      id,
      name: overrides.name || 'Kit Teste',
      sellPrice: overrides.sellPrice ?? 0,
      buyPrice: 0,
      stock: overrides.stock ?? 0,
      ...overrides,
      id,
      isKit: true,
    },
  });
  if (components.length > 0) {
    await prisma.kitItem.createMany({
      data: components.map(c => ({
        id: testId('kititem'),
        kitProductId: id,
        componentProductId: c.productId,
        quantity: c.quantity,
      })),
    });
  }
  return prisma.product.findUnique({ where: { id } });
}

// F9/F10 — cria um pedido pendente (presale) com itens, para testar
// cancelamento e confirmação em venda.
export async function createTestPresale(items, overrides = {}) {
  const id = overrides.id || testId('presale');
  const { items: _ignored, ...rest } = overrides;
  await prisma.presale.create({
    data: {
      id,
      status: 'pending',
      total: items.reduce((s, i) => s + (i.unitPrice ?? 0) * i.quantity, 0),
      ...rest,
      id,
      items: {
        create: items.map(i => ({
          id: testId('psitem'),
          productId: i.productId,
          productName: i.productName || 'Item de teste',
          quantity: i.quantity,
          unitPrice: i.unitPrice ?? 0,
          total: (i.unitPrice ?? 0) * i.quantity,
        })),
      },
    },
  });
  return prisma.presale.findUnique({ where: { id }, include: { items: true } });
}

export async function cleanupPresale(id) {
  await prisma.presaleItem.deleteMany({ where: { presaleId: id } }).catch(() => {});
  await prisma.presale.delete({ where: { id } }).catch(() => {});
}

// F11 — cria uma venda de teste através do checkout REAL (garante que o
// estoque já foi decrementado de verdade, como numa venda de produção),
// pronta para ser usada em testes de devolução/troca.
export async function checkoutTestSale(saleId, items, extra = {}) {
  const sale = { id: saleId, total: items.reduce((s, i) => s + i.price * i.quantity, 0), items, ...extra };
  const stockChanges = items.filter(i => i.productId).map(i => ({ productId: i.productId, delta: i.quantity }));
  const res = await api('POST', '/api/checkout', { sale, stockChanges, cashFlowEntries: [] });
  if (res.status !== 200) throw new Error(`checkoutTestSale falhou: ${JSON.stringify(res.json)}`);
  return res.json;
}

export async function createTestCustomer(overrides = {}) {
  const id = overrides.id || testId('cust');
  return prisma.customer.create({
    data: { id, name: overrides.name || 'Cliente Teste', credit: overrides.credit ?? 0, ...overrides, id },
  });
}

export async function getCustomerCredit(id) {
  const c = await prisma.customer.findUnique({ where: { id }, select: { credit: true } });
  return c?.credit;
}

export async function cleanupCustomer(id) {
  await prisma.customer.delete({ where: { id } }).catch(() => {});
}

export async function cleanupReturn(id) {
  await prisma.returnItem.deleteMany({ where: { returnId: id } }).catch(() => {});
  await prisma.exchangeItem.deleteMany({ where: { returnId: id } }).catch(() => {});
  await prisma.productReturn.delete({ where: { id } }).catch(() => {});
}
