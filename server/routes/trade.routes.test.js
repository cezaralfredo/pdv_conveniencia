// Testes de integração — POST /api/checkout/trade.
//
// Antes, este endpoint confiava no `stockChanges` calculado pelo CLIENTE
// para decidir quanto ajustar de estoque. Agora o servidor deriva sozinho
// a partir dos itens ORIGINAIS da venda (no banco) vs itens NOVOS da
// requisição, expandindo kits (server/services/kits.js) — `stockChanges`
// continua aceito no payload por compatibilidade, mas é ignorado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  api, startTestServer, stopTestServer, testId,
  createTestProduct, createKitProduct, getProductStock, cleanupSale, cleanupProduct,
  checkoutTestSale,
} from './_testHarness.js';

before(async () => { await startTestServer(); });
after(async () => { await stopTestServer(); });

test('/checkout/trade — com stockChanges MANIPULADO pelo cliente, o servidor calcula o valor correto mesmo assim', async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 10 });
  const saleId = testId('sale');
  try {
    await checkoutTestSale(saleId, [{ productId: product.id, quantity: 3, price: 10 }]);
    assert.equal(await getProductStock(product.id), 7);

    // Troca: reduz de 3 para 1 unidade — deveria devolver 2 ao estoque
    // (7 → 9). O `stockChanges` enviado é deliberadamente ERRADO/hostil:
    // diz para retirar 100 unidades (delta negativo enorme), o oposto do
    // que deveria acontecer.
    const tradeSale = {
      id: saleId,
      total: 10,
      registerId: null,
      items: [{ productId: product.id, quantity: 1, price: 10 }],
    };
    const fakeStockChanges = [{ productId: product.id, delta: -100 }];

    const res = await api('POST', '/api/checkout/trade', {
      sale: tradeSale,
      stockChanges: fakeStockChanges,
      cashFlowEntries: [],
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(await getProductStock(product.id), 9, 'servidor ignora o stockChanges manipulado e calcula 7 → 9 sozinho');
  } finally {
    await cleanupSale(saleId);
    await cleanupProduct(product.id);
  }
});

test('/checkout/trade — stockChanges VAZIO não impede o servidor de ajustar o estoque corretamente', async () => {
  const productA = await createTestProduct({ stock: 10, sellPrice: 10 });
  const productB = await createTestProduct({ stock: 10, sellPrice: 8 });
  const saleId = testId('sale');
  try {
    await checkoutTestSale(saleId, [{ productId: productA.id, quantity: 2, price: 10 }]);
    assert.equal(await getProductStock(productA.id), 8);

    // Troca completa: sai A, entra B — stockChanges enviado vazio de propósito.
    const tradeSale = {
      id: saleId,
      total: 16,
      registerId: null,
      items: [{ productId: productB.id, quantity: 2, price: 8 }],
    };
    const res = await api('POST', '/api/checkout/trade', { sale: tradeSale, stockChanges: [], cashFlowEntries: [] });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(await getProductStock(productA.id), 10, 'A é restaurado mesmo sem stockChanges dizer isso');
    assert.equal(await getProductStock(productB.id), 8, 'B é descontado mesmo sem stockChanges dizer isso');
  } finally {
    await cleanupSale(saleId);
    await cleanupProduct(productA.id);
    await cleanupProduct(productB.id);
  }
});

test('/checkout/trade — troca para um KIT ajusta os componentes reais', async () => {
  const productA = await createTestProduct({ stock: 10, sellPrice: 10 });
  const comp = await createTestProduct({ stock: 20, sellPrice: 4 });
  const kit = await createKitProduct([{ productId: comp.id, quantity: 3 }], { stock: 0, sellPrice: 12 });
  const saleId = testId('sale');
  try {
    await checkoutTestSale(saleId, [{ productId: productA.id, quantity: 1, price: 10 }]);
    assert.equal(await getProductStock(productA.id), 9);

    const tradeSale = {
      id: saleId,
      total: 12,
      registerId: null,
      items: [{ productId: kit.id, quantity: 1, price: 12 }],
    };
    const res = await api('POST', '/api/checkout/trade', {
      sale: tradeSale,
      stockChanges: [{ productId: kit.id, delta: -1 }], // manipulado/errado de propósito (aponta pro kit, não pro componente)
      cashFlowEntries: [],
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(await getProductStock(productA.id), 10, 'produto original é restaurado');
    assert.equal(await getProductStock(comp.id), 17, '20 - 3 (1 kit × 3 por kit) — componente real do kit recebido');
    assert.equal(await getProductStock(kit.id), 0, 'estoque do kit em si nunca muda');
  } finally {
    await cleanupSale(saleId);
    await cleanupProduct(kit.id);
    await cleanupProduct(comp.id);
    await cleanupProduct(productA.id);
  }
});

test('/checkout/trade — estoque insuficiente para o produto novo é rejeitado (calculado pelo servidor, não pelo stockChanges)', async () => {
  const productA = await createTestProduct({ stock: 10, sellPrice: 10 });
  const productB = await createTestProduct({ stock: 1, sellPrice: 8 });
  const saleId = testId('sale');
  try {
    await checkoutTestSale(saleId, [{ productId: productA.id, quantity: 1, price: 10 }]);

    const tradeSale = {
      id: saleId,
      total: 40,
      registerId: null,
      items: [{ productId: productB.id, quantity: 5, price: 8 }], // só há 1 em estoque
    };
    // stockChanges MENTE que está tudo bem (delta pequeno) — o servidor
    // precisa calcular sozinho que faltam 4 unidades e rejeitar.
    const res = await api('POST', '/api/checkout/trade', {
      sale: tradeSale,
      stockChanges: [{ productId: productB.id, delta: -1 }],
      cashFlowEntries: [],
    });
    assert.equal(res.status, 400);
    assert.match(res.json.error, /estoque insuficiente/i);
    assert.equal(await getProductStock(productA.id), 9, 'nada muda numa troca rejeitada');
    assert.equal(await getProductStock(productB.id), 1);
  } finally {
    await cleanupSale(saleId);
    await cleanupProduct(productA.id);
    await cleanupProduct(productB.id);
  }
});

test('CONCORRÊNCIA — duas trocas simultâneas e IDÊNTICAS da mesma venda aplicam o delta uma única vez', async () => {
  const product = await createTestProduct({ stock: 20, sellPrice: 10 });
  const saleId = testId('sale');
  try {
    await checkoutTestSale(saleId, [{ productId: product.id, quantity: 3, price: 10 }]);
    assert.equal(await getProductStock(product.id), 17);

    const tradeSale = {
      id: saleId,
      total: 50,
      registerId: null,
      items: [{ productId: product.id, quantity: 5, price: 10 }],
    };
    const body = { sale: tradeSale, stockChanges: [{ productId: product.id, delta: -2 }], cashFlowEntries: [] };

    const [r1, r2] = await Promise.all([
      api('POST', '/api/checkout/trade', body),
      api('POST', '/api/checkout/trade', body),
    ]);
    assert.equal(r1.status, 200, JSON.stringify(r1.json));
    assert.equal(r2.status, 200, JSON.stringify(r2.json));
    // Delta líquido de -2 (17 → 15) aplicado uma única vez, nunca -4 (13)
    assert.equal(await getProductStock(product.id), 15, 'delta aplicado uma única vez apesar da corrida');
  } finally {
    await cleanupSale(saleId);
    await cleanupProduct(product.id);
  }
});
