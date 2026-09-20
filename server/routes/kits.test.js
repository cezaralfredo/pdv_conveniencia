// Testes de integração — F14 (mapeamento e persistência de kits).
//
// Antes desta correção, a composição de um kit (`kitItems`) só existia no
// estado do navegador que editou o produto por último e nunca era salva no
// banco — o servidor não tinha como saber os componentes reais de um kit
// pra dar baixa correta neles. Ver server/services/kits.js e a tabela
// KitItem em prisma/schema.prisma.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  api, startTestServer, stopTestServer, testId,
  createTestProduct, createKitProduct, cleanupProduct,
} from './_testHarness.js';
import prisma from '../db/client.js';

before(async () => { await startTestServer(); });
after(async () => { await stopTestServer(); });

test('F14 — PUT persiste a composição do kit e GET a devolve', async () => {
  const compA = await createTestProduct({ stock: 10 });
  const compB = await createTestProduct({ stock: 10 });
  const kitId = testId('kit');
  try {
    const res = await api('PUT', `/api/products/${kitId}`, {
      name: 'Kit Persistido',
      sellPrice: 30,
      buyPrice: 10,
      isKit: true,
      kitItems: [
        { productId: compA.id, quantity: 2 },
        { productId: compB.id, quantity: 1 },
      ],
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));

    const getRes = await api('GET', `/api/products/${kitId}`);
    assert.equal(getRes.status, 200);
    assert.equal(getRes.json.isKit, true);
    const kitItems = getRes.json.kitItems || [];
    assert.equal(kitItems.length, 2);
    assert.ok(kitItems.some(ki => ki.productId === compA.id && ki.quantity === 2));
    assert.ok(kitItems.some(ki => ki.productId === compB.id && ki.quantity === 1));
  } finally {
    await cleanupProduct(kitId);
    await cleanupProduct(compA.id);
    await cleanupProduct(compB.id);
  }
});

test('F14 — editar a composição do kit substitui a receita antiga (não acumula)', async () => {
  const compA = await createTestProduct({ stock: 10 });
  const compB = await createTestProduct({ stock: 10 });
  const kitId = testId('kit');
  try {
    await api('PUT', `/api/products/${kitId}`, {
      name: 'Kit', sellPrice: 10, buyPrice: 5, isKit: true,
      kitItems: [{ productId: compA.id, quantity: 3 }],
    });
    await api('PUT', `/api/products/${kitId}`, {
      name: 'Kit', sellPrice: 10, buyPrice: 5, isKit: true,
      kitItems: [{ productId: compB.id, quantity: 5 }],
    });

    const rows = await prisma.kitItem.findMany({ where: { kitProductId: kitId } });
    assert.equal(rows.length, 1, 'receita antiga foi substituída, não somada');
    assert.equal(rows[0].componentProductId, compB.id);
    assert.equal(rows[0].quantity, 5);
  } finally {
    await cleanupProduct(kitId);
    await cleanupProduct(compA.id);
    await cleanupProduct(compB.id);
  }
});

test('F14 — desmarcar isKit limpa a composição', async () => {
  const compA = await createTestProduct({ stock: 10 });
  const kitId = testId('kit');
  try {
    await api('PUT', `/api/products/${kitId}`, {
      name: 'Kit', sellPrice: 10, buyPrice: 5, isKit: true,
      kitItems: [{ productId: compA.id, quantity: 2 }],
    });
    await api('PUT', `/api/products/${kitId}`, {
      name: 'Kit', sellPrice: 10, buyPrice: 5, isKit: false, kitItems: [],
    });

    const rows = await prisma.kitItem.findMany({ where: { kitProductId: kitId } });
    assert.equal(rows.length, 0);
  } finally {
    await cleanupProduct(kitId);
    await cleanupProduct(compA.id);
  }
});

test('F14 — venda de um kit baixa os COMPONENTES, nunca o estoque do próprio kit', async () => {
  const compA = await createTestProduct({ stock: 20, sellPrice: 5 });
  const compB = await createTestProduct({ stock: 20, sellPrice: 3 });
  const kit = await createKitProduct(
    [{ productId: compA.id, quantity: 2 }, { productId: compB.id, quantity: 1 }],
    { stock: 0, sellPrice: 15 }
  );
  const saleId = testId('sale');
  try {
    const sale = { id: saleId, total: 45, items: [{ productId: kit.id, quantity: 3, price: 15 }] };
    // stockChanges deliberadamente ERRADO/enganoso — o servidor precisa
    // ignorar isso e calcular sozinho a partir de sale.items (F14).
    const stockChanges = [{ productId: kit.id, delta: 3 }];

    const res = await api('POST', '/api/checkout', { sale, stockChanges, cashFlowEntries: [] });
    assert.equal(res.status, 200, JSON.stringify(res.json));

    const [kitAfter, aAfter, bAfter] = await Promise.all([
      prisma.product.findUnique({ where: { id: kit.id } }),
      prisma.product.findUnique({ where: { id: compA.id } }),
      prisma.product.findUnique({ where: { id: compB.id } }),
    ]);
    assert.equal(kitAfter.stock, 0, 'o kit em si nunca tem seu "estoque" mexido');
    assert.equal(aAfter.stock, 20 - 2 * 3, 'componente A: 2 por kit × 3 kits vendidos');
    assert.equal(bAfter.stock, 20 - 1 * 3, 'componente B: 1 por kit × 3 kits vendidos');
  } finally {
    await cleanupSaleAndCleanup(saleId, [kit.id, compA.id, compB.id]);
  }
});

test('F14 — cancelar venda de kit devolve estoque aos COMPONENTES', async () => {
  const compA = await createTestProduct({ stock: 20, sellPrice: 5 });
  const kit = await createKitProduct([{ productId: compA.id, quantity: 4 }], { stock: 0, sellPrice: 20 });
  const saleId = testId('sale');
  try {
    const sale = { id: saleId, total: 20, items: [{ productId: kit.id, quantity: 1, price: 20 }] };
    await api('POST', '/api/checkout', { sale, stockChanges: [], cashFlowEntries: [] });
    assert.equal((await prisma.product.findUnique({ where: { id: compA.id } })).stock, 16);

    const cancelRes = await api('POST', `/api/sales/${saleId}/cancel`, {});
    assert.equal(cancelRes.status, 200, JSON.stringify(cancelRes.json));
    assert.equal((await prisma.product.findUnique({ where: { id: compA.id } })).stock, 20, 'componente volta ao estoque original');
    assert.equal((await prisma.product.findUnique({ where: { id: kit.id } })).stock, 0, 'estoque do kit continua 0, nunca vira negativo nem é incrementado');
  } finally {
    await cleanupSaleAndCleanup(saleId, [kit.id, compA.id]);
  }
});

async function cleanupSaleAndCleanup(saleId, productIds) {
  await prisma.saleItem.deleteMany({ where: { saleId } }).catch(() => {});
  await prisma.sale.delete({ where: { id: saleId } }).catch(() => {});
  for (const id of productIds) await cleanupProduct(id);
}
