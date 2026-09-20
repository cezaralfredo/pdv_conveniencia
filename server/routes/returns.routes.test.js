// Testes de integração — POST /api/sales/:id/return (F11: devolução/troca
// atômica). Contra um Postgres REAL — ver server/routes/_testHarness.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  api, startTestServer, stopTestServer, testId,
  createTestProduct, createKitProduct, getProductStock, cleanupSale, cleanupProduct,
  checkoutTestSale, createTestCustomer, getCustomerCredit, cleanupCustomer, cleanupReturn,
} from './_testHarness.js';
import prisma from '../db/client.js';

before(async () => { await startTestServer(); });
after(async () => { await stopTestServer(); });

test('F11 — devolução de produto normal (refund) restaura o estoque e cria o registro', async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 10 });
  const saleId = testId('sale');
  const returnId = testId('return');
  try {
    await checkoutTestSale(saleId, [{ productId: product.id, quantity: 4, price: 10 }]);
    assert.equal(await getProductStock(product.id), 6);

    const res = await api('POST', `/api/sales/${saleId}/return`, {
      id: returnId,
      returnItems: [{ productId: product.id, name: product.name, quantity: 4, price: 10 }],
      exchangeItems: [],
      resolution: 'refund',
      refundMethod: 'Dinheiro',
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(await getProductStock(product.id), 10, 'estoque totalmente restaurado');
    assert.equal(res.json.productReturn.returnedTotal, 40);
    assert.equal(res.json.productReturn.returnItems.length, 1);

    const row = await prisma.productReturn.findUnique({ where: { id: returnId } });
    assert.ok(row, 'ProductReturn foi persistido');
    assert.equal(row.originalSaleId, saleId);
  } finally {
    await cleanupReturn(returnId);
    await cleanupSale(saleId);
    await cleanupProduct(product.id);
  }
});

test('F11 — devolução PARCIAL restaura só a quantidade devolvida', async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 10 });
  const saleId = testId('sale');
  const returnId = testId('return');
  try {
    await checkoutTestSale(saleId, [{ productId: product.id, quantity: 5, price: 10 }]);
    assert.equal(await getProductStock(product.id), 5);

    const res = await api('POST', `/api/sales/${saleId}/return`, {
      id: returnId,
      returnItems: [{ productId: product.id, name: product.name, quantity: 2, price: 10 }],
      exchangeItems: [],
      resolution: 'refund',
      refundMethod: 'Dinheiro',
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(await getProductStock(product.id), 7, '5 → 7 (só as 2 devolvidas, não as 5 vendidas)');
  } finally {
    await cleanupReturn(returnId);
    await cleanupSale(saleId);
    await cleanupProduct(product.id);
  }
});

test('F11 — devolução de KIT restaura os COMPONENTES, não o kit em si', async () => {
  const comp = await createTestProduct({ stock: 20, sellPrice: 5 });
  const kit = await createKitProduct([{ productId: comp.id, quantity: 3 }], { stock: 0, sellPrice: 15 });
  const saleId = testId('sale');
  const returnId = testId('return');
  try {
    await checkoutTestSale(saleId, [{ productId: kit.id, quantity: 2, price: 15 }]);
    assert.equal(await getProductStock(comp.id), 14, '20 - (3 por kit × 2 kits)');

    const res = await api('POST', `/api/sales/${saleId}/return`, {
      id: returnId,
      returnItems: [{ productId: kit.id, name: kit.name, quantity: 2, price: 15 }],
      exchangeItems: [],
      resolution: 'refund',
      refundMethod: 'Dinheiro',
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(await getProductStock(comp.id), 20, 'componente volta ao estoque original');
    assert.equal(await getProductStock(kit.id), 0, 'estoque do kit em si nunca muda');
  } finally {
    await cleanupReturn(returnId);
    await cleanupSale(saleId);
    await cleanupProduct(kit.id);
    await cleanupProduct(comp.id);
  }
});

test('F11 — troca de produto normal: devolve um, retira outro', async () => {
  const productA = await createTestProduct({ stock: 10, sellPrice: 10 });
  const productB = await createTestProduct({ stock: 10, sellPrice: 8 });
  const saleId = testId('sale');
  const returnId = testId('return');
  try {
    await checkoutTestSale(saleId, [{ productId: productA.id, quantity: 2, price: 10 }]);
    assert.equal(await getProductStock(productA.id), 8);

    const res = await api('POST', `/api/sales/${saleId}/return`, {
      id: returnId,
      returnItems: [{ productId: productA.id, name: productA.name, quantity: 2, price: 10 }],
      exchangeItems: [{ productId: productB.id, name: productB.name, quantity: 2, price: 8 }],
      resolution: 'exchange',
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(await getProductStock(productA.id), 10, 'produto devolvido volta ao estoque');
    assert.equal(await getProductStock(productB.id), 8, 'produto novo é retirado do estoque');
    assert.equal(res.json.productReturn.balance, 4, '20 devolvidos - 16 novos = 4 a devolver ao cliente');
  } finally {
    await cleanupReturn(returnId);
    await cleanupSale(saleId);
    await cleanupProduct(productA.id);
    await cleanupProduct(productB.id);
  }
});

test('F11 — troca ENVOLVENDO KIT (devolve produto normal, recebe kit) ajusta os componentes', async () => {
  const productA = await createTestProduct({ stock: 10, sellPrice: 10 });
  const comp = await createTestProduct({ stock: 20, sellPrice: 4 });
  const kit = await createKitProduct([{ productId: comp.id, quantity: 2 }], { stock: 0, sellPrice: 10 });
  const saleId = testId('sale');
  const returnId = testId('return');
  try {
    await checkoutTestSale(saleId, [{ productId: productA.id, quantity: 1, price: 10 }]);
    assert.equal(await getProductStock(productA.id), 9);

    const res = await api('POST', `/api/sales/${saleId}/return`, {
      id: returnId,
      returnItems: [{ productId: productA.id, name: productA.name, quantity: 1, price: 10 }],
      exchangeItems: [{ productId: kit.id, name: kit.name, quantity: 1, price: 10 }],
      resolution: 'exchange',
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(await getProductStock(productA.id), 10, 'produto devolvido volta ao estoque');
    assert.equal(await getProductStock(comp.id), 18, '20 - 2 (1 kit × 2 por kit) — componente do kit recebido');
    assert.equal(await getProductStock(kit.id), 0, 'estoque do kit em si nunca muda');
  } finally {
    await cleanupReturn(returnId);
    await cleanupSale(saleId);
    await cleanupProduct(kit.id);
    await cleanupProduct(comp.id);
    await cleanupProduct(productA.id);
  }
});

test('F11 — kit com quantidade MAIOR QUE 1 na receita multiplica corretamente', async () => {
  const comp = await createTestProduct({ stock: 50, sellPrice: 2 });
  const kit = await createKitProduct([{ productId: comp.id, quantity: 6 }], { stock: 0, sellPrice: 20 });
  const saleId = testId('sale');
  const returnId = testId('return');
  try {
    await checkoutTestSale(saleId, [{ productId: kit.id, quantity: 3, price: 20 }]);
    assert.equal(await getProductStock(comp.id), 50 - 6 * 3, '18 unidades saíram (6 por kit × 3 kits)');

    const res = await api('POST', `/api/sales/${saleId}/return`, {
      id: returnId,
      returnItems: [{ productId: kit.id, name: kit.name, quantity: 3, price: 20 }],
      exchangeItems: [],
      resolution: 'credit',
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(await getProductStock(comp.id), 50, 'todas as 18 unidades voltam (6 por kit × 3 kits)');
  } finally {
    await cleanupReturn(returnId);
    await cleanupSale(saleId);
    await cleanupProduct(kit.id);
    await cleanupProduct(comp.id);
  }
});

test('F11 — devolução de crédito credita o cliente pelo valor correto', async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 10 });
  const customer = await createTestCustomer({ credit: 5 });
  const saleId = testId('sale');
  const returnId = testId('return');
  try {
    await checkoutTestSale(saleId, [{ productId: product.id, quantity: 3, price: 10 }], { customerId: customer.id });

    const res = await api('POST', `/api/sales/${saleId}/return`, {
      id: returnId,
      returnItems: [{ productId: product.id, name: product.name, quantity: 3, price: 10 }],
      exchangeItems: [],
      resolution: 'credit',
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(await getCustomerCredit(customer.id), 35, '5 + 30 (3 unidades devolvidas × 10)');
  } finally {
    await cleanupReturn(returnId);
    await cleanupSale(saleId);
    await cleanupProduct(product.id);
    await cleanupCustomer(customer.id);
  }
});

test('F11 — tentativa de devolver quantidade MAIOR que a vendida é rejeitada', async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 10 });
  const saleId = testId('sale');
  const returnId = testId('return');
  try {
    await checkoutTestSale(saleId, [{ productId: product.id, quantity: 2, price: 10 }]);
    assert.equal(await getProductStock(product.id), 8);

    const res = await api('POST', `/api/sales/${saleId}/return`, {
      id: returnId,
      returnItems: [{ productId: product.id, name: product.name, quantity: 5, price: 10 }], // vendeu 2, tenta devolver 5
      exchangeItems: [],
      resolution: 'refund',
      refundMethod: 'Dinheiro',
    });
    assert.equal(res.status, 400);
    assert.match(res.json.error, /maior que a vendida/i);
    assert.equal(await getProductStock(product.id), 8, 'estoque não muda numa devolução rejeitada');

    const row = await prisma.productReturn.findUnique({ where: { id: returnId } });
    assert.equal(row, null, 'nenhum ProductReturn é criado numa devolução rejeitada');
  } finally {
    await cleanupSale(saleId);
    await cleanupProduct(product.id);
  }
});

test('F11 — estoque insuficiente para o produto recebido na troca: ROLLBACK TOTAL', async () => {
  const productA = await createTestProduct({ stock: 10, sellPrice: 10 });
  const productB = await createTestProduct({ stock: 1, sellPrice: 8 }); // só 1 em estoque
  const saleId = testId('sale');
  const returnId = testId('return');
  try {
    await checkoutTestSale(saleId, [{ productId: productA.id, quantity: 2, price: 10 }]);
    assert.equal(await getProductStock(productA.id), 8);

    const res = await api('POST', `/api/sales/${saleId}/return`, {
      id: returnId,
      returnItems: [{ productId: productA.id, name: productA.name, quantity: 2, price: 10 }],
      exchangeItems: [{ productId: productB.id, name: productB.name, quantity: 5, price: 8 }], // pede 5, só há 1
      resolution: 'exchange',
    });
    assert.equal(res.status, 400);
    assert.match(res.json.error, /estoque insuficiente/i);

    // Rollback total: nem o produto devolvido (A) foi restaurado, nem B foi
    // descontado, nem o ProductReturn foi criado.
    assert.equal(await getProductStock(productA.id), 8, 'A não é restaurado — tudo ou nada');
    assert.equal(await getProductStock(productB.id), 1, 'B não é descontado');
    const row = await prisma.productReturn.findUnique({ where: { id: returnId } });
    assert.equal(row, null, 'nenhum ProductReturn é criado quando a operação falha no meio');
  } finally {
    await cleanupSale(saleId);
    await cleanupProduct(productA.id);
    await cleanupProduct(productB.id);
  }
});

test('F11 — reenviar a MESMA devolução (mesmo id) não duplica nada', async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 10 });
  const saleId = testId('sale');
  const returnId = testId('return');
  try {
    await checkoutTestSale(saleId, [{ productId: product.id, quantity: 4, price: 10 }]);
    assert.equal(await getProductStock(product.id), 6);

    const body = {
      id: returnId,
      returnItems: [{ productId: product.id, name: product.name, quantity: 4, price: 10 }],
      exchangeItems: [],
      resolution: 'refund',
      refundMethod: 'Dinheiro',
    };
    const first = await api('POST', `/api/sales/${saleId}/return`, body);
    assert.equal(first.status, 200, JSON.stringify(first.json));
    assert.equal(await getProductStock(product.id), 10);

    const second = await api('POST', `/api/sales/${saleId}/return`, body);
    assert.equal(second.status, 200, JSON.stringify(second.json));
    assert.equal(second.json.alreadyProcessed, true);
    assert.equal(await getProductStock(product.id), 10, 'reenvio não soma mais 4 (não vira 14)');

    const count = await prisma.productReturn.count({ where: { originalSaleId: saleId } });
    assert.equal(count, 1, 'apenas um ProductReturn, mesmo após duas chamadas');
  } finally {
    await cleanupReturn(returnId);
    await cleanupSale(saleId);
    await cleanupProduct(product.id);
  }
});

test('CONCORRÊNCIA — duas requisições simultâneas da mesma devolução não duplicam estoque nem ProductReturn', async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 10 });
  const saleId = testId('sale');
  const returnId = testId('return');
  try {
    await checkoutTestSale(saleId, [{ productId: product.id, quantity: 4, price: 10 }]);
    assert.equal(await getProductStock(product.id), 6);

    const body = {
      id: returnId,
      returnItems: [{ productId: product.id, name: product.name, quantity: 4, price: 10 }],
      exchangeItems: [],
      resolution: 'refund',
      refundMethod: 'Dinheiro',
    };
    const [r1, r2] = await Promise.all([
      api('POST', `/api/sales/${saleId}/return`, body),
      api('POST', `/api/sales/${saleId}/return`, body),
    ]);
    assert.equal(r1.status, 200, JSON.stringify(r1.json));
    assert.equal(r2.status, 200, JSON.stringify(r2.json));
    assert.equal(await getProductStock(product.id), 10, 'nunca 14 (estoque devolvido duas vezes)');

    const count = await prisma.productReturn.count({ where: { originalSaleId: saleId } });
    assert.equal(count, 1, 'apenas um ProductReturn, mesmo com duas requisições simultâneas');
  } finally {
    await cleanupReturn(returnId);
    await cleanupSale(saleId);
    await cleanupProduct(product.id);
  }
});
