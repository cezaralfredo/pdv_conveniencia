// Testes de integração — segunda rodada de correções da auditoria geral
// (Postgres real, banco de teste): lançamento manual de caixa, livro-caixa
// imutável no sync, crédito de cliente, pedido/consulta públicos, senhas com
// scrypt, "zerar dados" e backup completo. Vendedor de verdade (sem
// 'configuracoes', sem admin/gerente) onde a regra é de permissão.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import prisma from '../db/client.js';
import { createSession } from '../middleware/session.js';
import { hashPassword } from '../utils/crypto.js';
import { APP_HASH_PREFIX } from '../utils/constants.js';
import {
  api, startTestServer, stopTestServer, testId,
  createTestProduct, cleanupProduct, cleanupSale, checkoutTestSale,
  createTestCustomer, cleanupCustomer, withSettingsLock,
} from './_testHarness.js';

// Aprovação pela senha PESSOAL de um gerente deste arquivo — não mexe na senha
// gerencial compartilhada, que outro arquivo de teste usa em paralelo.
const MANAGER_PASSWORD = 'gerente-hard-2468';
let managerUsername;
let seller;
let sellerRegister;
const roleId = testId('role');
const managerRoleId = testId('role');
const createdUsers = [];
const createdFlows = [];

const asSeller = (method, path, body) => api(method, path, body, { sessionId: seller.sessionId });

before(async () => {
  await startTestServer();
  await prisma.companySettings.upsert({ where: { id: 'company' }, update: {}, create: { id: 'company', name: 'Empresa Teste' } });
  managerUsername = testId('gerente');
  await prisma.role.create({ data: { id: managerRoleId, name: `Gerente Hard ${managerRoleId}`, permissions: [] } });
  const manager = await prisma.user.create({
    data: { id: testId('user'), name: 'Gerente Hard', username: managerUsername, password: hashPassword(MANAGER_PASSWORD), roleId: managerRoleId },
  });
  createdUsers.push(manager.id);

  await prisma.role.create({ data: { id: roleId, name: `Vendedor Hard ${roleId}`, permissions: ['pdv', 'pedidos', 'clientes', 'caixa'] } });
  const user = await prisma.user.create({
    data: { id: testId('user'), name: 'Vendedor Hard', username: testId('vend'), password: hashPassword('x'), roleId },
  });
  createdUsers.push(user.id);
  seller = { id: user.id, username: user.username, sessionId: await createSession(user.id, user.username, '127.0.0.1') };
  sellerRegister = await prisma.cashRegister.create({
    data: { id: testId('reg'), openingBalance: 100, status: 'open', operatorId: seller.id, operatorName: 'Vendedor Hard' },
  });
});

after(async () => {
  await prisma.cashFlowVoid.deleteMany({ where: { originalEntryId: { in: createdFlows } } }).catch(() => {});
  await prisma.cashFlow.deleteMany({ where: { OR: [{ id: { in: createdFlows } }, { registerId: sellerRegister.id }] } }).catch(() => {});
  await prisma.cashRegister.deleteMany({ where: { id: sellerRegister.id } }).catch(() => {});
  await prisma.user.deleteMany({ where: { id: { in: createdUsers } } }).catch(() => {});
  await prisma.role.deleteMany({ where: { id: { in: [roleId, managerRoleId] } } }).catch(() => {});
  await stopTestServer();
});

const approvalToken = async () => {
  const res = await asSeller('POST', '/api/manager-auth/verify-basic', { password: MANAGER_PASSWORD, actionLabel: 'Teste' });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  return res.json.approvalToken;
};

// Chamada pública com IP próprio (limite por IP isolado entre testes).
const publicCall = async (method, path, body, ip = `10.0.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`) => {
  const { baseUrl } = await startTestServer();
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
};

// ── Lançamento manual de caixa ──────────────────────────────────────────────

test('retirada manual sem a senha do gerente é recusada pelo servidor; com a senha, entra', async () => {
  const id = testId('cf');
  createdFlows.push(id);
  const entry = { id, type: 'out', amount: 50, description: 'Retirada teste', registerId: sellerRegister.id, paymentMethod: 'Dinheiro' };

  const denied = await asSeller('POST', '/api/cashFlow/manual', entry);
  assert.equal(denied.status, 403);
  assert.equal(await prisma.cashFlow.findUnique({ where: { id } }), null);

  const ok = await asSeller('POST', '/api/cashFlow/manual', { ...entry, managerApprovalToken: await approvalToken() });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  const saved = await prisma.cashFlow.findUnique({ where: { id } });
  assert.equal(saved.type, 'out');
  assert.equal(saved.operatorId, seller.id);
});

test('operador não lança no caixa de outro operador', async () => {
  const other = await prisma.cashRegister.create({ data: { id: testId('reg'), openingBalance: 0, status: 'open', operatorId: testId('op') } });
  const id = testId('cf');
  try {
    const res = await asSeller('POST', '/api/cashFlow/manual', {
      id, type: 'in', amount: 10, description: 'Reforço', registerId: other.id, managerApprovalToken: await approvalToken(),
    });
    assert.equal(res.status, 403);
    assert.equal(await prisma.cashFlow.findUnique({ where: { id } }), null);
  } finally {
    await prisma.cashRegister.delete({ where: { id: other.id } }).catch(() => {});
  }
});

test('sync genérico: saída nova de vendedor é ignorada; lançamento existente nunca é alterado nem "desanulado"', async () => {
  const existingId = testId('cf');
  createdFlows.push(existingId);
  await prisma.cashFlow.create({
    data: { id: existingId, type: 'out', amount: 30, description: 'Sangria antiga', registerId: sellerRegister.id, voided: true, voidedReason: 'errada' },
  });
  const newOutId = testId('cf');
  const newInId = testId('cf');
  createdFlows.push(newOutId, newInId);

  const res = await asSeller('POST', '/api/cashFlow/sync', [
    { id: existingId, type: 'out', amount: 1, description: 'Sangria antiga', registerId: sellerRegister.id, voided: false },
    { id: newOutId, type: 'out', amount: 500, description: 'Saída sem senha', registerId: sellerRegister.id },
    { id: newInId, type: 'in', amount: 20, description: 'Pagamento Parcial Pedido #X', registerId: sellerRegister.id },
  ]);
  assert.equal(res.status, 200, JSON.stringify(res.json));

  const existing = await prisma.cashFlow.findUnique({ where: { id: existingId } });
  assert.equal(existing.amount, 30, 'valor não muda');
  assert.equal(existing.voided, true, 'estorno não é desfeito');
  assert.equal(await prisma.cashFlow.findUnique({ where: { id: newOutId } }), null, 'saída sem aprovação não entra');
  assert.ok(await prisma.cashFlow.findUnique({ where: { id: newInId } }), 'entrada (pagamento de pedido) continua entrando');
});

test('checkout não aceita lançamento de saída junto com a venda', async () => {
  const product = await createTestProduct({ stock: 10 });
  const saleId = testId('sale');
  try {
    const res = await asSeller('POST', '/api/checkout', {
      sale: { id: saleId, total: 10, items: [{ productId: product.id, quantity: 1, price: 10 }] },
      stockChanges: [],
      cashFlowEntries: [{ id: testId('cf'), type: 'out', amount: 500, description: 'saída escondida' }],
    });
    assert.equal(res.status, 400);
    assert.equal(await prisma.sale.findUnique({ where: { id: saleId } }), null);
  } finally {
    await cleanupSale(saleId);
    await cleanupProduct(product.id);
  }
});

// ── Crédito de cliente ─────────────────────────────────────────────────────

test('crédito: vendedor só credita a partir de uma venda recente do mesmo cliente, uma vez por venda', async () => {
  const customer = await createTestCustomer({ credit: 0 });
  const otherCustomer = await createTestCustomer({ credit: 0 });
  const product = await createTestProduct({ stock: 10 });
  const saleId = testId('sale');
  try {
    await checkoutTestSale(saleId, [{ productId: product.id, quantity: 1, price: 10 }], { customerId: customer.id });

    assert.equal((await asSeller('POST', `/api/customers/${customer.id}/adjust-credit`, { delta: 500 })).status, 403, 'crédito avulso, sem venda');
    assert.equal((await asSeller('POST', `/api/customers/${otherCustomer.id}/adjust-credit`, { delta: 5, saleId })).status, 403, 'venda de outro cliente');

    const ok = await asSeller('POST', `/api/customers/${customer.id}/adjust-credit`, { delta: 5, saleId });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal((await prisma.customer.findUnique({ where: { id: customer.id } })).credit, 5);

    const again = await asSeller('POST', `/api/customers/${customer.id}/adjust-credit`, { delta: 5, saleId });
    assert.equal(again.status, 409, 'mesma venda não gera crédito duas vezes');
    assert.equal((await prisma.customer.findUnique({ where: { id: customer.id } })).credit, 5);

    const debit = await asSeller('POST', `/api/customers/${customer.id}/adjust-credit`, { delta: -2 });
    assert.equal(debit.status, 200, 'débito continua liberado');

    const logs = await prisma.auditLog.count({ where: { action: 'CUSTOMER_CREDIT_ADJUSTED', entityId: customer.id } });
    assert.equal(logs, 2, 'todo ajuste fica na auditoria');
  } finally {
    await prisma.auditLog.deleteMany({ where: { entityId: { in: [customer.id, otherCustomer.id] } } }).catch(() => {});
    await cleanupSale(saleId);
    await cleanupProduct(product.id);
    await cleanupCustomer(customer.id);
    await cleanupCustomer(otherCustomer.id);
  }
});

// ── Pedido e consulta públicos ──────────────────────────────────────────────

test('pedido público usa o preço de atacado do cadastro, não o que o navegador manda', () => withSettingsLock(async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 10, wholesalePrice: 7.5 });
  const wasOnline = (await prisma.companySettings.findUnique({ where: { id: 'company' } })).catalogOnline;
  await prisma.companySettings.update({ where: { id: 'company' }, data: { catalogOnline: true } });
  let presaleId;
  try {
    const res = await publicCall('POST', '/api/public/order', {
      customerName: 'Cliente Atacado', customerPhone: '85999990000',
      items: [{ productId: product.id, name: 'x', quantity: 4, price: 0.01 }], total: 0.04,
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    presaleId = res.json.orderId;
    const presale = await prisma.presale.findUnique({ where: { id: presaleId }, include: { items: true } });
    assert.equal(presale.items[0].unitPrice, 7.5);
    assert.equal(presale.total, 30);
  } finally {
    if (presaleId) {
      await prisma.presaleItem.deleteMany({ where: { presaleId } });
      await prisma.presale.delete({ where: { id: presaleId } });
    }
    await prisma.companySettings.update({ where: { id: 'company' }, data: { catalogOnline: wasOnline } });
    await cleanupProduct(product.id);
  }
}));

test('pedido público: produto sem preço de atacado é recusado; loja offline não recebe pedido', () => withSettingsLock(async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 10, wholesalePrice: 0 });
  const wasOnline = (await prisma.companySettings.findUnique({ where: { id: 'company' } })).catalogOnline;
  await prisma.companySettings.update({ where: { id: 'company' }, data: { catalogOnline: true } });
  try {
    const noWholesale = await publicCall('POST', '/api/public/order', {
      customerName: 'Cliente', items: [{ productId: product.id, quantity: 1, price: 10 }],
    });
    assert.equal(noWholesale.status, 400);

    await prisma.companySettings.update({ where: { id: 'company' }, data: { catalogOnline: false } });
    const offline = await publicCall('POST', '/api/public/order', {
      customerName: 'Cliente', items: [{ productId: product.id, quantity: 1, price: 10 }],
    });
    assert.equal(offline.status, 403);
  } finally {
    await prisma.companySettings.update({ where: { id: 'company' }, data: { catalogOnline: wasOnline } });
    await cleanupProduct(product.id);
  }
}));

test('pedido do catálogo de varejo grava sem login, com preço do cadastro (promoção) e taxa só se for de uma faixa', () => withSettingsLock(async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 10, promoPrice: 8, promoActive: true });
  const before = await prisma.companySettings.findUnique({ where: { id: 'company' } });
  await prisma.companySettings.update({
    where: { id: 'company' },
    data: { catalogOnline: true, deliveryTiers: JSON.stringify([{ maxKm: 1, fee: 0 }, { maxKm: 3, fee: 5 }]), deliveryUntil: null, freeDeliveryMinOrder: 0 },
  });
  const presaleIds = [];
  try {
    const ok = await publicCall('POST', '/api/public/catalog-order', {
      customerName: 'Cliente Varejo', customerPhone: '85999990001', customerAddress: 'Rua A, 1, Bairro, Fortaleza/CE',
      deliveryMethod: 'delivery', deliveryFee: 5, paymentMethod: 'Pix',
      items: [{ productId: product.id, quantity: 3, price: 0.01 }],
    });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    presaleIds.push(ok.json.orderId);
    const presale = await prisma.presale.findUnique({ where: { id: ok.json.orderId }, include: { items: true } });
    assert.equal(presale.source, 'catalog');
    assert.equal(presale.stockReserved, false, 'pedido do catálogo não baixa estoque ao chegar');
    assert.equal(presale.items[0].unitPrice, 8, 'preço promocional do cadastro');
    assert.equal(presale.deliveryFee, 5);
    assert.equal(presale.total, 29);
    assert.equal(presale.paymentMethod, 'Pix');

    const fakeFee = await publicCall('POST', '/api/public/catalog-order', {
      customerName: 'Cliente Varejo', customerPhone: '85999990001', deliveryMethod: 'delivery', deliveryFee: 0.5,
      items: [{ productId: product.id, quantity: 1 }],
    });
    assert.equal(fakeFee.status, 200, JSON.stringify(fakeFee.json));
    presaleIds.push(fakeFee.json.orderId);
    assert.equal((await prisma.presale.findUnique({ where: { id: fakeFee.json.orderId } })).deliveryFee, 0, 'taxa fora das faixas não é aceita');

    await prisma.product.update({ where: { id: product.id }, data: { hideFromCatalog: true } });
    const hidden = await publicCall('POST', '/api/public/catalog-order', {
      customerName: 'Cliente Varejo', customerPhone: '85999990001', items: [{ productId: product.id, quantity: 1 }],
    });
    assert.equal(hidden.status, 400, 'produto fora do catálogo não entra');
  } finally {
    for (const id of presaleIds.filter(Boolean)) {
      await prisma.presaleItem.deleteMany({ where: { presaleId: id } });
      await prisma.presale.delete({ where: { id } });
    }
    await prisma.companySettings.update({
      where: { id: 'company' },
      data: { catalogOnline: before.catalogOnline, deliveryTiers: before.deliveryTiers, deliveryUntil: before.deliveryUntil, freeDeliveryMinOrder: before.freeDeliveryMinOrder },
    });
    await cleanupProduct(product.id);
  }
}));

test('entrega grátis só a partir do mínimo em produtos; abaixo paga a próxima faixa', () => withSettingsLock(async () => {
  const product = await createTestProduct({ stock: 50, sellPrice: 10 });
  const before = await prisma.companySettings.findUnique({ where: { id: 'company' } });
  await prisma.companySettings.update({
    where: { id: 'company' },
    data: { catalogOnline: true, deliveryTiers: JSON.stringify([{ maxKm: 1, fee: 0 }, { maxKm: 3, fee: 5 }, { maxKm: 6, fee: 8 }]), deliveryUntil: null, freeDeliveryMinOrder: 30 },
  });
  const presaleIds = [];
  const order = async (quantity, fee) => {
    const r = await publicCall('POST', '/api/public/catalog-order', {
      customerName: 'Cliente Frete', customerPhone: '85999990002', deliveryMethod: 'delivery', deliveryFee: fee,
      items: [{ productId: product.id, quantity }],
    });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    presaleIds.push(r.json.orderId);
    return prisma.presale.findUnique({ where: { id: r.json.orderId } });
  };
  try {
    const low = await order(2, 0);   // R$ 20 até 1 km
    assert.equal(low.deliveryFee, 5, 'abaixo do mínimo a faixa grátis paga a próxima (R$ 5)');
    assert.equal(low.total, 25);
    const okFree = await order(3, 0); // R$ 30 até 1 km
    assert.equal(okFree.deliveryFee, 0, 'a partir do mínimo continua grátis');
    const far = await order(1, 8);   // R$ 10 a 5 km: taxa normal, sem mínimo
    assert.equal(far.deliveryFee, 8);
  } finally {
    for (const id of presaleIds.filter(Boolean)) {
      await prisma.presaleItem.deleteMany({ where: { presaleId: id } });
      await prisma.presale.delete({ where: { id } });
    }
    await prisma.companySettings.update({
      where: { id: 'company' },
      data: { catalogOnline: before.catalogOnline, deliveryTiers: before.deliveryTiers, deliveryUntil: before.deliveryUntil, freeDeliveryMinOrder: before.freeDeliveryMinOrder },
    });
    await cleanupProduct(product.id);
  }
}));

test('pedido público tem limite de envios por IP', async () => {
  const ip = `10.99.${Math.floor(Math.random() * 250)}.1`;
  const statuses = [];
  for (let i = 0; i < 6; i++) {
    statuses.push((await publicCall('POST', '/api/public/order', { customerName: '', items: [] }, ip)).status);
  }
  assert.deepEqual(statuses.slice(0, 5), [400, 400, 400, 400, 400]);
  assert.equal(statuses[5], 429);
});

test('consulta pública de cliente exige o telefone completo e encontra telefone salvo com máscara', async () => {
  const customer = await createTestCustomer({ name: 'Maria Máscara', phone: '(85) 98877-6655', address: 'Rua A, 1' });
  try {
    const full = await publicCall('GET', '/api/public/customer-lookup?phone=85988776655');
    assert.equal(full.json?.name, 'Maria Máscara');
    const partial = await publicCall('GET', '/api/public/customer-lookup?phone=98877665');
    assert.equal(partial.json, null, 'parte do número não revela endereço');
  } finally {
    await cleanupCustomer(customer.id);
  }
});

// ── Senhas ──────────────────────────────────────────────────────────────────

test('senha no formato antigo (SHA-256) continua entrando e é convertida para scrypt no login', async () => {
  const username = testId('legacy');
  const legacy = crypto.createHash('sha256').update(APP_HASH_PREFIX + 'senha-antiga').digest('hex');
  const user = await prisma.user.create({ data: { id: testId('user'), name: 'Legado', username, password: legacy, roleId } });
  createdUsers.push(user.id);

  const res = await api('POST', '/api/auth/login', { username, password: 'senha-antiga' });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  const stored = (await prisma.user.findUnique({ where: { id: user.id } })).password;
  assert.match(stored, /^scrypt\$/);

  const again = await api('POST', '/api/auth/login', { username, password: 'senha-antiga' });
  assert.equal(again.status, 200, 'continua entrando depois da conversão');
  const wrong = await api('POST', '/api/auth/login', { username, password: 'errada' });
  assert.equal(wrong.status, 401);
});

// ── Zerar dados / backup ────────────────────────────────────────────────────

test('"zerar dados" é recusado para quem não é admin', async () => {
  const before = await prisma.sale.count();
  assert.equal((await asSeller('DELETE', '/api/transaction-data')).status, 403);
  assert.equal(await prisma.sale.count(), before);
});

test('backup completo inclui as tabelas que antes ficavam de fora', async () => {
  const res = await api('GET', '/api/backup');
  assert.equal(res.status, 200);
  for (const key of ['payables', 'receivables', 'stockMovements', 'kitItems', 'purchaseOrders', 'employees', 'employeeAdvances', 'employeeSettlements', 'cashFlowVoids']) {
    assert.ok(Array.isArray(res.json.data[key]), `backup tem ${key}`);
  }
});
