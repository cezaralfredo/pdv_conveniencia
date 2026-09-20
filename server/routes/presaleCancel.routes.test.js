// Testes de integração — POST /api/presales/:id/cancel (F9).
//
// Antes, cancelar um pedido pendente era duas chamadas HTTP separadas
// (ajustar estoque + salvar status), sem checagem de status dentro de uma
// transação — vulnerável a duas tentativas simultâneas devolvendo estoque
// duas vezes, e sem expandir kits ao devolver. Ver server/routes/checkout.routes.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  api, startTestServer, stopTestServer,
  createTestProduct, createKitProduct, getProductStock, cleanupProduct,
  createTestPresale, cleanupPresale,
} from './_testHarness.js';
import prisma from '../db/client.js';

before(async () => { await startTestServer(); });
after(async () => { await stopTestServer(); });

test('F9 — cancelar pedido pendente devolve exatamente a quantidade reservada', async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 5 });
  const presale = await createTestPresale([{ productId: product.id, quantity: 3, unitPrice: 5 }]);
  try {
    const res = await api('POST', `/api/presales/${presale.id}/cancel`, {});
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(await getProductStock(product.id), 13, '10 + 3 reservadas de volta');

    const row = await prisma.presale.findUnique({ where: { id: presale.id } });
    assert.equal(row.status, 'cancelled');
  } finally {
    await cleanupPresale(presale.id);
    await cleanupProduct(product.id);
  }
});

test('F9 — cancelar o mesmo pedido duas vezes (sequencial) não devolve estoque duas vezes', async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 5 });
  const presale = await createTestPresale([{ productId: product.id, quantity: 3, unitPrice: 5 }]);
  try {
    const first = await api('POST', `/api/presales/${presale.id}/cancel`, {});
    assert.equal(first.status, 200);
    assert.equal(await getProductStock(product.id), 13);

    const second = await api('POST', `/api/presales/${presale.id}/cancel`, {});
    assert.equal(second.status, 200);
    assert.equal(second.json.alreadyCancelled, true);
    assert.equal(await getProductStock(product.id), 13, 'segunda tentativa não soma mais 3 (não vira 16)');
  } finally {
    await cleanupPresale(presale.id);
    await cleanupProduct(product.id);
  }
});

test('CONCORRÊNCIA — duas tentativas simultâneas de cancelar o mesmo pedido restauram uma única vez', async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 5 });
  const presale = await createTestPresale([{ productId: product.id, quantity: 3, unitPrice: 5 }]);
  try {
    const [c1, c2] = await Promise.all([
      api('POST', `/api/presales/${presale.id}/cancel`, {}),
      api('POST', `/api/presales/${presale.id}/cancel`, {}),
    ]);
    assert.equal(c1.status, 200, JSON.stringify(c1.json));
    assert.equal(c2.status, 200, JSON.stringify(c2.json));
    assert.equal(await getProductStock(product.id), 13, 'nunca 16 (dupla devolução)');
  } finally {
    await cleanupPresale(presale.id);
    await cleanupProduct(product.id);
  }
});

test('F9 — cancelar pedido com um KIT devolve os COMPONENTES, não o kit em si', async () => {
  const comp = await createTestProduct({ stock: 20, sellPrice: 5 });
  const kit = await createKitProduct([{ productId: comp.id, quantity: 3 }], { stock: 0, sellPrice: 15 });
  const presale = await createTestPresale([{ productId: kit.id, quantity: 2, unitPrice: 15 }]);
  try {
    const res = await api('POST', `/api/presales/${presale.id}/cancel`, {});
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(await getProductStock(comp.id), 26, '20 + (3 por kit × 2 kits) = 26');
    assert.equal(await getProductStock(kit.id), 0, 'estoque do kit em si continua 0');
  } finally {
    await cleanupPresale(presale.id);
    await cleanupProduct(kit.id);
    await cleanupProduct(comp.id);
  }
});
