// Testes de integração — estoque de pedidos (Presale) ao finalizar/cancelar.
// Postgres REAL (banco de teste), rotas reais via _testHarness.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  api, startTestServer, stopTestServer, testId,
  createTestProduct, getProductStock, cleanupSale, cleanupProduct,
  createTestPresale, cleanupPresale,
} from './_testHarness.js';
import prisma from '../db/client.js';
import { presaleReservesStock } from '../services/presaleStock.js';

before(async () => { await startTestServer(); });
after(async () => { await stopTestServer(); });

const makeSale = (id, items, extra = {}) => ({
  id, total: items.reduce((s, i) => s + i.price * i.quantity, 0), items, ...extra,
});

// Simula o PDV salvando o pedido: baixa (reserva) o estoque dos itens
const reserve = (productId, qty) => api('POST', '/api/products/stock-adjust', {
  changes: [{ productId, delta: -qty, type: 'manual_adjustment', idempotencyKey: testId('reserve') }],
});

test('regra: pedido do PDV reservou; catálogo/atacado/integrações não; campo explícito manda', () => {
  assert.equal(presaleReservesStock({ source: null }), true);
  assert.equal(presaleReservesStock({ source: 'local' }), true);
  assert.equal(presaleReservesStock({ source: 'catalog' }), false);
  assert.equal(presaleReservesStock({ source: 'atacado' }), false);
  assert.equal(presaleReservesStock({ source: 'ifood' }), false);
  assert.equal(presaleReservesStock({ source: 'catalog', stockReserved: true }), true, 'pedido do catálogo salvo de novo pelo PDV');
  assert.equal(presaleReservesStock({ source: null, stockReserved: false }), false);
});

test('finalizar pedido do PDV com um item RETIRADO devolve a reserva desse item ao estoque', async () => {
  const keep = await createTestProduct({ stock: 10, sellPrice: 5 });
  const removed = await createTestProduct({ stock: 10, sellPrice: 3 });
  const presale = await createTestPresale([
    { productId: keep.id, quantity: 2, unitPrice: 5 },
    { productId: removed.id, quantity: 3, unitPrice: 3 },
  ]);
  const saleId = testId('sale');
  try {
    await reserve(keep.id, 2);
    await reserve(removed.id, 3);
    assert.equal(await getProductStock(removed.id), 7);

    // No PDV, o operador tirou o segundo item e finalizou só com o primeiro
    const sale = makeSale(saleId, [{ productId: keep.id, quantity: 2, price: 5 }], { presaleId: presale.id });
    const res = await api('POST', '/api/checkout', { sale, stockChanges: [], cashFlowEntries: [] });
    assert.equal(res.status, 200, JSON.stringify(res.json));

    assert.equal(await getProductStock(keep.id), 8, 'item vendido: reserva vira venda, sem baixar de novo');
    assert.equal(await getProductStock(removed.id), 10, 'item retirado: as 3 reservadas voltam pro estoque');
    const mov = await prisma.stockMovement.findFirst({ where: { productId: removed.id, referenceId: saleId } });
    assert.ok(mov, 'devolução registrada no extrato de estoque');
    assert.equal(mov.quantity, 3);
  } finally {
    await cleanupSale(saleId);
    await cleanupPresale(presale.id);
    await prisma.stockMovement.deleteMany({ where: { productId: { in: [keep.id, removed.id] } } }).catch(() => {});
    await cleanupProduct(keep.id);
    await cleanupProduct(removed.id);
  }
});

test('finalizar pedido do PDV com quantidade REDUZIDA devolve só a diferença', async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 5 });
  const presale = await createTestPresale([{ productId: product.id, quantity: 5, unitPrice: 5 }]);
  const saleId = testId('sale');
  try {
    await reserve(product.id, 5);
    const sale = makeSale(saleId, [{ productId: product.id, quantity: 2, price: 5 }], { presaleId: presale.id });
    const res = await api('POST', '/api/checkout', { sale, stockChanges: [], cashFlowEntries: [] });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(await getProductStock(product.id), 8, '10 - 2 vendidas = 8 (as 3 que saíram do pedido voltaram)');
  } finally {
    await cleanupSale(saleId);
    await cleanupPresale(presale.id);
    await prisma.stockMovement.deleteMany({ where: { productId: product.id } }).catch(() => {});
    await cleanupProduct(product.id);
  }
});

test('finalizar pedido do CATÁLOGO (nunca reservou) baixa o estoque da venda inteira', async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 5 });
  const presale = await createTestPresale([{ productId: product.id, quantity: 4, unitPrice: 5 }], { source: 'catalog' });
  const saleId = testId('sale');
  try {
    const sale = makeSale(saleId, [{ productId: product.id, quantity: 4, price: 5 }], { presaleId: presale.id });
    const res = await api('POST', '/api/checkout', { sale, stockChanges: [], cashFlowEntries: [] });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(await getProductStock(product.id), 6, 'antes ficava em 10: descontava uma reserva que não existia');
  } finally {
    await cleanupSale(saleId);
    await cleanupPresale(presale.id);
    await prisma.stockMovement.deleteMany({ where: { productId: product.id } }).catch(() => {});
    await cleanupProduct(product.id);
  }
});

test('cancelar pedido do CATÁLOGO não devolve estoque que nunca saiu', async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 5 });
  const presale = await createTestPresale([{ productId: product.id, quantity: 4, unitPrice: 5 }], { source: 'catalog' });
  try {
    const res = await api('POST', `/api/presales/${presale.id}/cancel`);
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(await getProductStock(product.id), 10, 'antes subia pra 14');
  } finally {
    await cleanupPresale(presale.id);
    await prisma.stockMovement.deleteMany({ where: { productId: product.id } }).catch(() => {});
    await cleanupProduct(product.id);
  }
});

test('cancelar pedido do PDV continua devolvendo a reserva', async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 5 });
  const presale = await createTestPresale([{ productId: product.id, quantity: 4, unitPrice: 5 }], { stockReserved: true });
  try {
    await reserve(product.id, 4);
    const res = await api('POST', `/api/presales/${presale.id}/cancel`);
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(await getProductStock(product.id), 10);
  } finally {
    await cleanupPresale(presale.id);
    await prisma.stockMovement.deleteMany({ where: { productId: product.id } }).catch(() => {});
    await cleanupProduct(product.id);
  }
});

test('stock-levels: devolve o estoque atual (usado pelo PDV ao voltar pra aba)', async () => {
  const product = await createTestProduct({ stock: 7 });
  try {
    await reserve(product.id, 2);
    const res = await api('GET', '/api/products/stock-levels');
    assert.equal(res.status, 200);
    const row = res.json.find(r => r.id === product.id);
    assert.deepEqual(row, { id: product.id, stock: 5 });
  } finally {
    await prisma.stockMovement.deleteMany({ where: { productId: product.id } }).catch(() => {});
    await cleanupProduct(product.id);
  }
});
