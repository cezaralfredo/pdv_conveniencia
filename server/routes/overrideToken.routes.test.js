// Testes de integração — autorização de gerente para preço manual
// (OverrideToken persistido no banco, consumido dentro da transação da venda).
//
// Regressão do problema relatado no PDV: o operador digitava a senha do
// gerente, mas se a venda demorasse (>5 min), o servidor reiniciasse, ou o
// checkout falhasse e fosse reenviado, o sistema pedia a autorização de novo.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import prisma from '../db/client.js';
import { issueOverrideToken } from '../services/overrideAuth.js';
import {
  api, startTestServer, stopTestServer, testId, createTestProduct, cleanupProduct, cleanupSale,
  createTestCustomer, cleanupCustomer,
} from './_testHarness.js';

const issued = [];
before(async () => { await startTestServer(); });
after(async () => {
  const crypto = await import('crypto');
  const hashes = issued.map(t => crypto.createHash('sha256').update(t).digest('hex'));
  await prisma.overrideToken.deleteMany({ where: { tokenHash: { in: hashes } } }).catch(() => {});
  await stopTestServer();
});

async function newToken(type = 'manualPrice') {
  const token = await issueOverrideToken(prisma, {
    type, requesterId: 'test-user-stock-audit', requesterUsername: 'teste.estoque',
    authorizerName: 'Gerente Teste', method: 'manager_password', reason: '',
  });
  issued.push(token);
  return token;
}

const tokenRow = async (token) => {
  const crypto = await import('crypto');
  return prisma.overrideToken.findUnique({ where: { tokenHash: crypto.createHash('sha256').update(token).digest('hex') } });
};

// Venda com 1 item em preço manual (3,50 no lugar do oficial 3,99).
const manualPriceCheckout = (saleId, productId, token, quantity = 1) => api('POST', '/api/checkout', {
  sale: {
    id: saleId,
    total: 3.5 * quantity,
    items: [{ productId, quantity, price: 3.5, name: 'Skol', priceOverride: { mode: 'unit' }, ...(token ? { overrideAuthToken: token } : {}) }],
  },
  stockChanges: [{ productId, delta: quantity }],
  cashFlowEntries: [],
});

test('preço manual autorizado: venda passa e a autorização fica registrada como usada nessa venda', async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 3.99 });
  const saleId = testId('sale');
  const token = await newToken();
  try {
    const res = await manualPriceCheckout(saleId, product.id, token);
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const row = await tokenRow(token);
    assert.ok(row.usedAt, 'token marcado como usado');
    assert.equal(row.usedBySaleId, saleId);
  } finally {
    await cleanupSale(saleId);
    await cleanupProduct(product.id);
  }
});

test('preço manual sem autorização continua sendo rejeitado', async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 3.99 });
  const saleId = testId('sale');
  try {
    const res = await manualPriceCheckout(saleId, product.id, null);
    assert.notEqual(res.status, 200);
    assert.match(res.json.error, /exige autorização de gerente/);
    assert.equal(await prisma.sale.findUnique({ where: { id: saleId } }), null);
  } finally {
    await cleanupProduct(product.id);
  }
});

test('autorização vale por horas, não por 5 minutos', async () => {
  const token = await newToken();
  const row = await tokenRow(token);
  assert.ok(row.expiresAt.getTime() - Date.now() > 11 * 60 * 60_000, 'validade de pelo menos 11h');
});

test('checkout que FALHA não gasta a autorização — a nova tentativa passa sem pedir a senha de novo', async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 3.99 });
  const customer = await createTestCustomer({ credit: 0 });
  const token = await newToken();
  const failedSaleId = testId('sale');
  const okSaleId = testId('sale');
  try {
    // Usa R$ 1 de crédito de um cliente sem saldo: a checagem de crédito vem
    // DEPOIS do consumo da autorização na transação, então a venda falha com
    // a autorização já marcada — e o rollback tem que desfazer essa marcação.
    const failed = await api('POST', '/api/checkout', {
      sale: {
        id: failedSaleId, total: 2.5, customerId: customer.id, usedCredit: 1,
        items: [{ productId: product.id, quantity: 1, price: 3.5, name: 'Skol', priceOverride: { mode: 'unit' }, overrideAuthToken: token }],
      },
      stockChanges: [{ productId: product.id, delta: 1 }],
      cashFlowEntries: [],
    });
    assert.notEqual(failed.status, 200, 'venda sem crédito suficiente deve falhar');
    assert.match(failed.json.error, /Crédito insuficiente/);
    assert.equal((await tokenRow(token)).usedAt, null, 'consumo desfeito junto com a venda que falhou');

    // Nova tentativa (outro id de venda) com a MESMA autorização
    const ok = await manualPriceCheckout(okSaleId, product.id, token, 1);
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal((await tokenRow(token)).usedBySaleId, okSaleId);
  } finally {
    await cleanupSale(failedSaleId);
    await cleanupSale(okSaleId);
    await cleanupProduct(product.id);
    await cleanupCustomer(customer.id);
  }
});

test('autorização é de uso único: não serve para uma segunda venda', async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 3.99 });
  const token = await newToken();
  const s1 = testId('sale');
  const s2 = testId('sale');
  try {
    assert.equal((await manualPriceCheckout(s1, product.id, token)).status, 200);
    const second = await manualPriceCheckout(s2, product.id, token);
    assert.notEqual(second.status, 200);
    assert.match(second.json.error, /exige autorização de gerente/);
    assert.equal(await prisma.sale.findUnique({ where: { id: s2 } }), null);
  } finally {
    await cleanupSale(s1);
    await cleanupSale(s2);
    await cleanupProduct(product.id);
  }
});

test('autorização vencida é rejeitada', async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 3.99 });
  const token = await newToken();
  const saleId = testId('sale');
  try {
    const crypto = await import('crypto');
    await prisma.overrideToken.update({
      where: { tokenHash: crypto.createHash('sha256').update(token).digest('hex') },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const res = await manualPriceCheckout(saleId, product.id, token);
    assert.notEqual(res.status, 200);
    assert.match(res.json.error, /exige autorização de gerente/);
  } finally {
    await cleanupSale(saleId);
    await cleanupProduct(product.id);
  }
});

test('CONCORRÊNCIA — duas vendas diferentes com a mesma autorização ao mesmo tempo: só uma passa', async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 3.99 });
  const token = await newToken();
  const s1 = testId('sale');
  const s2 = testId('sale');
  try {
    const [r1, r2] = await Promise.all([
      manualPriceCheckout(s1, product.id, token),
      manualPriceCheckout(s2, product.id, token),
    ]);
    const okCount = [r1, r2].filter(r => r.status === 200).length;
    assert.equal(okCount, 1, `exatamente uma venda aprovada (${r1.status}/${r2.status})`);
    const created = await prisma.sale.count({ where: { id: { in: [s1, s2] } } });
    assert.equal(created, 1);
  } finally {
    await cleanupSale(s1);
    await cleanupSale(s2);
    await cleanupProduct(product.id);
  }
});
