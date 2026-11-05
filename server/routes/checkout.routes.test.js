// Testes de integração — /api/checkout e /api/sales/:id/cancel (F1).
//
// Diferente dos testes de tradeTransaction.js (tx mockado), estes rodam
// contra um Postgres REAL (DATABASE_URL do ambiente) através de um servidor
// Express real montado em server/routes/_testHarness.js — é a única forma
// de comprovar idempotência e ausência de overselling sob concorrência real
// (isolamento Serializable de verdade, não a ordem de chamadas de um mock).
//
// Requer DATABASE_URL apontando para um banco de TESTE isolado — nunca para
// produção. Ver server/routes/_testHarness.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  api, startTestServer, stopTestServer, testId,
  createTestProduct, getProductStock, countStockMovements, cleanupSale, cleanupProduct,
  createTestPresale, cleanupPresale,
} from './_testHarness.js';
import prisma from '../db/client.js';

before(async () => { await startTestServer(); });
after(async () => { await stopTestServer(); });

const makeSale = (id, items, extra = {}) => ({
  id,
  total: items.reduce((s, i) => s + i.price * i.quantity, 0),
  items,
  ...extra,
});

test('F1 — checkout: baixa exatamente a quantidade vendida (10 → 8)', async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 4 });
  const saleId = testId('sale');
  try {
    const sale = makeSale(saleId, [{ productId: product.id, quantity: 2, price: 4 }]);
    const stockChanges = [{ productId: product.id, delta: 2 }];

    const res = await api('POST', '/api/checkout', { sale, stockChanges, cashFlowEntries: [] });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(await getProductStock(product.id), 8);
  } finally {
    await cleanupSale(saleId);
    await cleanupProduct(product.id);
  }
});

test('F1 — checkout: reenviar EXATAMENTE a mesma venda (mesmo sale.id) não baixa estoque de novo', async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 4 });
  const saleId = testId('sale');
  try {
    const sale = makeSale(saleId, [{ productId: product.id, quantity: 2, price: 4 }]);
    const stockChanges = [{ productId: product.id, delta: 2 }];

    const first = await api('POST', '/api/checkout', { sale, stockChanges, cashFlowEntries: [] });
    assert.equal(first.status, 200, JSON.stringify(first.json));
    assert.equal(await getProductStock(product.id), 8, 'primeira chamada: 10 → 8');

    // Reenvio EXATO do mesmo comando (mesmo sale.id, mesmos stockChanges) —
    // simula retry de rede/timeout do cliente.
    const second = await api('POST', '/api/checkout', { sale, stockChanges, cashFlowEntries: [] });
    assert.equal(second.status, 200, JSON.stringify(second.json));
    assert.equal(await getProductStock(product.id), 8, 'reenvio: continua 8, não vira 6');

    // Terceira chamada, por garantia — idempotência não pode "gastar" numa segunda tentativa
    const third = await api('POST', '/api/checkout', { sale, stockChanges, cashFlowEntries: [] });
    assert.equal(third.status, 200);
    assert.equal(await getProductStock(product.id), 8);

    // Nenhuma movimentação duplicada no histórico
    const movements = await countStockMovements({ referenceId: saleId, type: 'sale' });
    assert.equal(movements, 1, 'apenas 1 StockMovement de venda, mesmo após 3 chamadas');
  } finally {
    await cleanupSale(saleId);
    await cleanupProduct(product.id);
  }
});

test('F1 — checkout: reenvio com múltiplos produtos não duplica nenhum deles', async () => {
  const p1 = await createTestProduct({ stock: 10, sellPrice: 4 });
  const p2 = await createTestProduct({ stock: 20, sellPrice: 2 });
  const saleId = testId('sale');
  try {
    const sale = makeSale(saleId, [
      { productId: p1.id, quantity: 3, price: 4 },
      { productId: p2.id, quantity: 5, price: 2 },
    ]);
    const stockChanges = [
      { productId: p1.id, delta: 3 },
      { productId: p2.id, delta: 5 },
    ];

    await api('POST', '/api/checkout', { sale, stockChanges, cashFlowEntries: [] });
    assert.equal(await getProductStock(p1.id), 7);
    assert.equal(await getProductStock(p2.id), 15);

    await api('POST', '/api/checkout', { sale, stockChanges, cashFlowEntries: [] });
    assert.equal(await getProductStock(p1.id), 7, 'produto 1 não sofre segunda baixa');
    assert.equal(await getProductStock(p2.id), 15, 'produto 2 não sofre segunda baixa');
  } finally {
    await cleanupSale(saleId);
    await cleanupProduct(p1.id);
    await cleanupProduct(p2.id);
  }
});

test('F1 — checkout: estoque insuficiente é rejeitado e não altera o estoque', async () => {
  const product = await createTestProduct({ stock: 5, sellPrice: 10 });
  const saleId = testId('sale');
  try {
    const sale = makeSale(saleId, [{ productId: product.id, quantity: 6, price: 10 }]);
    const stockChanges = [{ productId: product.id, delta: 6 }];

    const res = await api('POST', '/api/checkout', { sale, stockChanges, cashFlowEntries: [] });
    assert.equal(res.status, 400);
    assert.match(res.json.error, /estoque insuficiente/i);
    assert.equal(await getProductStock(product.id), 5, 'estoque não muda numa venda rejeitada');
  } finally {
    await cleanupSale(saleId);
    await cleanupProduct(product.id);
  }
});

test('OFFLINE — venda sincronizada depois com estoque insuficiente é aceita, zera o estoque e informa a falta', async () => {
  const product = await createTestProduct({ stock: 5, sellPrice: 10 });
  const saleId = testId('sale');
  try {
    const sale = makeSale(saleId, [{ productId: product.id, quantity: 6, price: 10 }]);

    const res = await api('POST', '/api/checkout', { sale, stockChanges: [], cashFlowEntries: [], offline: true });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(await getProductStock(product.id), 0, 'baixa só o que existia (5 → 0), nunca negativo');
    assert.equal(res.json.stockShortages.length, 1);
    assert.equal(res.json.stockShortages[0].shortage, 1, 'faltou 1 unidade');

    // Reenvio da mesma venda offline (fila reenviou após timeout) não baixa de novo
    const again = await api('POST', '/api/checkout', { sale, stockChanges: [], cashFlowEntries: [], offline: true });
    assert.equal(again.status, 200, JSON.stringify(again.json));
    assert.equal(await getProductStock(product.id), 0);
  } finally {
    await cleanupSale(saleId);
    await cleanupProduct(product.id);
  }
});

test('CONCORRÊNCIA — duas vendas simultâneas disputando o mesmo estoque nunca consomem mais do que existe', async () => {
  // Estoque = 10; Venda A pede 7, Venda B pede 6 — juntas passariam de 10.
  const product = await createTestProduct({ stock: 10, sellPrice: 1 });
  const saleAId = testId('saleA');
  const saleBId = testId('saleB');
  try {
    const saleA = makeSale(saleAId, [{ productId: product.id, quantity: 7, price: 1 }]);
    const saleB = makeSale(saleBId, [{ productId: product.id, quantity: 6, price: 1 }]);

    const [resA, resB] = await Promise.all([
      api('POST', '/api/checkout', { sale: saleA, stockChanges: [{ productId: product.id, delta: 7 }], cashFlowEntries: [] }),
      api('POST', '/api/checkout', { sale: saleB, stockChanges: [{ productId: product.id, delta: 6 }], cashFlowEntries: [] }),
    ]);

    const oks = [resA, resB].filter(r => r.status === 200);
    const fails = [resA, resB].filter(r => r.status !== 200);

    assert.equal(oks.length, 1, `exatamente uma das duas vendas deve ser aprovada (A=${resA.status}, B=${resB.status})`);
    assert.equal(fails.length, 1, 'a outra deve ser rejeitada por estoque insuficiente');
    assert.match(fails[0].json.error, /estoque insuficiente/i);

    const finalStock = await getProductStock(product.id);
    assert.ok(finalStock === 3 || finalStock === 4, `estoque final deve refletir só a venda aprovada (7→3 ou 6→4), veio ${finalStock}`);
    assert.ok(finalStock >= 0, 'estoque nunca fica negativo');
  } finally {
    await cleanupSale(saleAId);
    await cleanupSale(saleBId);
    await cleanupProduct(product.id);
  }
});

test('Cancelamento — venda 10→8, cancelar→10, cancelar de novo→continua 10', async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 4 });
  const saleId = testId('sale');
  try {
    const sale = makeSale(saleId, [{ productId: product.id, quantity: 2, price: 4 }]);
    await api('POST', '/api/checkout', { sale, stockChanges: [{ productId: product.id, delta: 2 }], cashFlowEntries: [] });
    assert.equal(await getProductStock(product.id), 8);

    const firstCancel = await api('POST', `/api/sales/${saleId}/cancel`, {});
    assert.equal(firstCancel.status, 200, JSON.stringify(firstCancel.json));
    assert.equal(await getProductStock(product.id), 10, 'primeiro cancelamento devolve ao estoque original');

    const secondCancel = await api('POST', `/api/sales/${saleId}/cancel`, {});
    assert.equal(secondCancel.status, 200);
    assert.equal(secondCancel.json.alreadyCancelled, true);
    assert.equal(await getProductStock(product.id), 10, 'segundo cancelamento NÃO soma mais 2 (não vira 12)');

    const thirdCancel = await api('POST', `/api/sales/${saleId}/cancel`, {});
    assert.equal(await getProductStock(product.id), 10, 'terceira tentativa também não altera nada');
  } finally {
    await cleanupSale(saleId);
    await cleanupProduct(product.id);
  }
});

test('CONCORRÊNCIA — duas tentativas simultâneas de cancelar a mesma venda restauram o estoque só uma vez', async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 4 });
  const saleId = testId('sale');
  try {
    const sale = makeSale(saleId, [{ productId: product.id, quantity: 2, price: 4 }]);
    await api('POST', '/api/checkout', { sale, stockChanges: [{ productId: product.id, delta: 2 }], cashFlowEntries: [] });
    assert.equal(await getProductStock(product.id), 8);

    const [c1, c2] = await Promise.all([
      api('POST', `/api/sales/${saleId}/cancel`, {}),
      api('POST', `/api/sales/${saleId}/cancel`, {}),
    ]);

    assert.equal(c1.status, 200, JSON.stringify(c1.json));
    assert.equal(c2.status, 200, JSON.stringify(c2.json));
    assert.equal(await getProductStock(product.id), 10, 'estoque volta a 10, nunca 12 (duplo estorno)');
  } finally {
    await cleanupSale(saleId);
    await cleanupProduct(product.id);
  }
});

test('F10 — confirmar um pedido pendente em venda não baixa de novo o que já estava reservado', async () => {
  // Estoque começa em 10. O pedido reserva 4 unidades na criação (como
  // POS2.tsx confirmSaveOrder já faz hoje) — estoque cai pra 6. Ao
  // confirmar o MESMO pedido como venda (mesmos 4 itens), o checkout não
  // pode baixar de novo: o servidor calcula o delta a partir do pedido
  // real no banco, nunca do stockChanges que o cliente monta comparando
  // com o cache local dele.
  const product = await createTestProduct({ stock: 10, sellPrice: 5 });
  const presale = await createTestPresale([{ productId: product.id, quantity: 4, unitPrice: 5 }]);
  const saleId = testId('sale');
  try {
    await api('POST', '/api/products/stock-adjust', {
      changes: [{ productId: product.id, delta: -4, type: 'manual_adjustment', idempotencyKey: testId('reserve') }],
    });
    assert.equal(await getProductStock(product.id), 6, 'reserva do pedido já decrementou o estoque');

    const sale = makeSale(saleId, [{ productId: product.id, quantity: 4, price: 5 }], { presaleId: presale.id });
    const res = await api('POST', '/api/checkout', { sale, stockChanges: [{ productId: product.id, delta: 4 }], cashFlowEntries: [] });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(await getProductStock(product.id), 6, 'confirmar o pedido como venda NÃO baixa de novo (continua 6, não vira 2)');
  } finally {
    await cleanupSale(saleId);
    await cleanupPresale(presale.id);
    await cleanupProduct(product.id);
  }
});

test('F10 — confirmar pedido com quantidade AUMENTADA baixa só a diferença', async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 5 });
  const presale = await createTestPresale([{ productId: product.id, quantity: 4, unitPrice: 5 }]);
  const saleId = testId('sale');
  try {
    await api('POST', '/api/products/stock-adjust', {
      changes: [{ productId: product.id, delta: -4, type: 'manual_adjustment', idempotencyKey: testId('reserve') }],
    });
    assert.equal(await getProductStock(product.id), 6);

    // Confirma com 6 unidades em vez das 4 originalmente reservadas —
    // só a diferença (2) deve ser baixada agora.
    const sale = makeSale(saleId, [{ productId: product.id, quantity: 6, price: 5 }], { presaleId: presale.id });
    const res = await api('POST', '/api/checkout', { sale, stockChanges: [{ productId: product.id, delta: 6 }], cashFlowEntries: [] });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(await getProductStock(product.id), 4, '6 → 4 (só a diferença de 2 é baixada, não as 6 inteiras)');
  } finally {
    await cleanupSale(saleId);
    await cleanupPresale(presale.id);
    await cleanupProduct(product.id);
  }
});

test('F8 — excluir uma venda ATIVA (não cancelada) é bloqueado', async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 5 });
  const saleId = testId('sale');
  try {
    const sale = makeSale(saleId, [{ productId: product.id, quantity: 2, price: 5 }]);
    await api('POST', '/api/checkout', { sale, stockChanges: [{ productId: product.id, delta: 2 }], cashFlowEntries: [] });
    assert.equal(await getProductStock(product.id), 8);

    const delRes = await api('DELETE', `/api/sale/${saleId}`);
    assert.equal(delRes.status, 409, JSON.stringify(delRes.json));
    assert.match(delRes.json.error, /cancele a venda/i);

    const stillExists = await prisma.sale.findUnique({ where: { id: saleId } });
    assert.ok(stillExists, 'a venda continua existindo — exclusão foi bloqueada');
    assert.equal(await getProductStock(product.id), 8, 'estoque não muda numa exclusão bloqueada');
  } finally {
    await cleanupSale(saleId);
    await cleanupProduct(product.id);
  }
});

test('F8 — excluir uma venda JÁ CANCELADA funciona normalmente', async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 5 });
  const saleId = testId('sale');
  try {
    const sale = makeSale(saleId, [{ productId: product.id, quantity: 2, price: 5 }]);
    await api('POST', '/api/checkout', { sale, stockChanges: [{ productId: product.id, delta: 2 }], cashFlowEntries: [] });
    await api('POST', `/api/sales/${saleId}/cancel`, {});
    assert.equal(await getProductStock(product.id), 10);

    const delRes = await api('DELETE', `/api/sale/${saleId}`);
    assert.equal(delRes.status, 200, JSON.stringify(delRes.json));

    const stillExists = await prisma.sale.findUnique({ where: { id: saleId } });
    assert.equal(stillExists, null, 'venda cancelada pode ser excluída de verdade');
  } finally {
    await cleanupProduct(product.id);
  }
});
