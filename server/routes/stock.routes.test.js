// Testes de integração — POST /api/products/stock-adjust (F3) e
// PUT /api/products/:id (F5), contra um Postgres REAL. Ver
// server/routes/_testHarness.js para o porquê de não usar Prisma mockado
// aqui: idempotência e concorrência só se comprovam com transações reais.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  api, startTestServer, stopTestServer, testId,
  createTestProduct, getProductStock, countStockMovements, cleanupProduct,
} from './_testHarness.js';

before(async () => { await startTestServer(); });
after(async () => { await stopTestServer(); });

test('F3 — stock-adjust: delta positivo aplicado corretamente (10 → 15)', async () => {
  const product = await createTestProduct({ stock: 10 });
  try {
    const res = await api('POST', '/api/products/stock-adjust', {
      changes: [{ productId: product.id, delta: 5, type: 'purchase_entry', idempotencyKey: testId('op') }],
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(await getProductStock(product.id), 15);
  } finally {
    await cleanupProduct(product.id);
  }
});

test('F3 — stock-adjust: repetir a MESMA operação (mesma idempotencyKey) não reaplica o delta', async () => {
  const product = await createTestProduct({ stock: 10 });
  const opId = testId('op');
  try {
    const first = await api('POST', '/api/products/stock-adjust', {
      changes: [{ productId: product.id, delta: 5, type: 'purchase_entry', idempotencyKey: opId }],
    });
    assert.equal(first.status, 200, JSON.stringify(first.json));
    assert.equal(await getProductStock(product.id), 15, 'primeira chamada: 10 → 15');

    const second = await api('POST', '/api/products/stock-adjust', {
      changes: [{ productId: product.id, delta: 5, type: 'purchase_entry', idempotencyKey: opId }],
    });
    assert.equal(second.status, 200, JSON.stringify(second.json));
    assert.equal(await getProductStock(product.id), 15, 'segunda chamada (mesma operação): continua 15, não vira 20');
    assert.equal(second.json.changes[0].deduped, true, 'resposta sinaliza que foi deduplicada');

    // Delta negativo na sequência, com uma SEGUNDA chave de operação
    const opId2 = testId('op');
    const third = await api('POST', '/api/products/stock-adjust', {
      changes: [{ productId: product.id, delta: -3, type: 'manual_adjustment', idempotencyKey: opId2 }],
    });
    assert.equal(third.status, 200);
    assert.equal(await getProductStock(product.id), 12, '15 → 12');

    const fourth = await api('POST', '/api/products/stock-adjust', {
      changes: [{ productId: product.id, delta: -3, type: 'manual_adjustment', idempotencyKey: opId2 }],
    });
    assert.equal(fourth.status, 200);
    assert.equal(await getProductStock(product.id), 12, 'repetir a operação negativa: continua 12, não vira 9');

    // Só duas movimentações reais no histórico, apesar de 4 chamadas
    const movements = await countStockMovements({ productId: product.id });
    assert.equal(movements, 2, 'apenas 2 StockMovement reais (uma por operação distinta), não 4');
  } finally {
    await cleanupProduct(product.id);
  }
});

test('F3 — a mesma referenceId pode gerar mais de uma movimentação legítima (chave de idempotência é por COMANDO, não por documento)', async () => {
  // Duas edições distintas da "mesma venda" (mesmo referenceId) são duas
  // operações diferentes — cada uma com sua própria idempotencyKey — e
  // ambas devem ser aplicadas. Isso comprova que referenceId+type+productId
  // sozinho NÃO poderia ser a chave (bloquearia a segunda edição legítima).
  const product = await createTestProduct({ stock: 10 });
  const referenceId = testId('sale');
  try {
    const first = await api('POST', '/api/products/stock-adjust', {
      changes: [{ productId: product.id, delta: -2, type: 'edit_sale', referenceId, idempotencyKey: testId('op') }],
    });
    assert.equal(first.status, 200);
    assert.equal(await getProductStock(product.id), 8);

    const second = await api('POST', '/api/products/stock-adjust', {
      changes: [{ productId: product.id, delta: -1, type: 'edit_sale', referenceId, idempotencyKey: testId('op') }],
    });
    assert.equal(second.status, 200);
    assert.equal(await getProductStock(product.id), 7, 'segunda edição da mesma venda também é aplicada');

    const movements = await countStockMovements({ referenceId, type: 'edit_sale' });
    assert.equal(movements, 2, 'duas movimentações legítimas com o mesmo referenceId');
  } finally {
    await cleanupProduct(product.id);
  }
});

test('CONCORRÊNCIA — duas chamadas simultâneas com a MESMA idempotencyKey aplicam o delta uma única vez', async () => {
  const product = await createTestProduct({ stock: 10 });
  const opId = testId('op');
  try {
    const [r1, r2] = await Promise.all([
      api('POST', '/api/products/stock-adjust', {
        changes: [{ productId: product.id, delta: 5, type: 'purchase_entry', idempotencyKey: opId }],
      }),
      api('POST', '/api/products/stock-adjust', {
        changes: [{ productId: product.id, delta: 5, type: 'purchase_entry', idempotencyKey: opId }],
      }),
    ]);

    assert.equal(r1.status, 200, JSON.stringify(r1.json));
    assert.equal(r2.status, 200, JSON.stringify(r2.json));
    assert.equal(await getProductStock(product.id), 15, 'estoque final é 15, nunca 20 (delta aplicado só uma vez)');

    const movements = await countStockMovements({ productId: product.id });
    assert.equal(movements, 1, 'só um StockMovement gravado, mesmo com duas requisições simultâneas idênticas');
  } finally {
    await cleanupProduct(product.id);
  }
});

test('F5 — PUT /api/products/:id não sobrescreve estoque alterado por uma venda concorrente', async () => {
  // Cenário do relatório de auditoria: recebimento (+5) seguido de uma venda
  // concorrente (-2) ANTES do formulário de recebimento terminar de salvar
  // os outros dados do produto. O PUT final (com o "stock" antigo/congelado
  // que o formulário carregou) NÃO pode reverter a venda.
  const product = await createTestProduct({ stock: 10, name: 'Produto F5' });
  try {
    // 1. Recebimento: +5 via ajuste atômico (10 → 15)
    const receipt = await api('POST', '/api/products/stock-adjust', {
      changes: [{ productId: product.id, delta: 5, type: 'purchase_entry', idempotencyKey: testId('op') }],
    });
    assert.equal(receipt.status, 200);
    const stockAfterReceipt = receipt.json.changes[0].newStock;
    assert.equal(stockAfterReceipt, 15);

    // 2. Venda concorrente: -2 via ajuste atômico, simulando uma venda real
    // que aconteceu ENQUANTO o formulário de recebimento ainda estava com a
    // tela aberta (15 → 13).
    const concurrentSale = await api('POST', '/api/products/stock-adjust', {
      changes: [{ productId: product.id, delta: -2, type: 'sale', idempotencyKey: testId('op') }],
    });
    assert.equal(concurrentSale.status, 200);
    assert.equal(await getProductStock(product.id), 13);

    // 3. O formulário de recebimento agora termina de salvar os OUTROS
    // dados cadastrais do produto (nome, preço etc.) via PUT — mas ainda
    // carrega `stock: 15` no payload, capturado ANTES da venda concorrente
    // (exatamente como GoodsReceipt.tsx/ProductForm.tsx fazem, reenviando o
    // `newStock` do passo 1). O servidor deve IGNORAR esse `stock` para um
    // produto já existente.
    const putResult = await api('PUT', `/api/products/${product.id}`, {
      name: 'Produto F5 Atualizado',
      sellPrice: 10,
      buyPrice: 5,
      stock: stockAfterReceipt, // 15 — valor "congelado", propositalmente desatualizado
    });
    assert.equal(putResult.status, 200, JSON.stringify(putResult.json));

    // Resultado obrigatório: 13, NUNCA 15.
    assert.equal(await getProductStock(product.id), 13, 'PUT não pode reverter a venda concorrente para 15');
  } finally {
    await cleanupProduct(product.id);
  }
});

test('F5 — PUT /api/products/:id ainda permite definir o estoque inicial ao CRIAR um produto novo', async () => {
  const id = testId('prod-new');
  try {
    const res = await api('PUT', `/api/products/${id}`, {
      name: 'Produto Novo via PUT',
      sellPrice: 20,
      buyPrice: 10,
      stock: 7,
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(await getProductStock(id), 7, 'estoque inicial de um produto novo é gravado normalmente');
  } finally {
    await cleanupProduct(id);
  }
});
