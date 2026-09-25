// Testes de integração — POST /api/sales/:id/edit (F6: edição de venda
// atômica). Contra um Postgres REAL — ver server/routes/_testHarness.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  api, startTestServer, stopTestServer, testId,
  createTestProduct, createKitProduct, getProductStock, cleanupSale, cleanupProduct,
} from './_testHarness.js';
import prisma from '../db/client.js';

before(async () => { await startTestServer(); });
after(async () => { await stopTestServer(); });

async function checkoutSale(saleId, items) {
  const sale = { id: saleId, total: items.reduce((s, i) => s + i.price * i.quantity, 0), items };
  const stockChanges = items.filter(i => i.productId).map(i => ({ productId: i.productId, delta: i.quantity }));
  const res = await api('POST', '/api/checkout', { sale, stockChanges, cashFlowEntries: [] });
  assert.equal(res.status, 200, `setup checkout falhou: ${JSON.stringify(res.json)}`);
  return res.json;
}

test('F6 — edição de venda: aumento de quantidade (3 → 5) desconta a diferença do estoque', async () => {
  const product = await createTestProduct({ stock: 20, sellPrice: 10 });
  const saleId = testId('sale');
  try {
    await checkoutSale(saleId, [{ productId: product.id, quantity: 3, price: 10 }]);
    assert.equal(await getProductStock(product.id), 17);

    const res = await api('POST', `/api/sales/${saleId}/edit`, {
      items: [{ productId: product.id, quantity: 5, price: 10 }],
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(await getProductStock(product.id), 15, '17 → 15 (mais 2 unidades saem do estoque)');
    assert.equal(res.json.total, 50);
  } finally {
    await cleanupSale(saleId);
    await cleanupProduct(product.id);
  }
});

test('F6 — edição de venda: redução de quantidade (5 → 3) devolve a diferença ao estoque', async () => {
  const product = await createTestProduct({ stock: 20, sellPrice: 10 });
  const saleId = testId('sale');
  try {
    await checkoutSale(saleId, [{ productId: product.id, quantity: 5, price: 10 }]);
    assert.equal(await getProductStock(product.id), 15);

    const res = await api('POST', `/api/sales/${saleId}/edit`, {
      items: [{ productId: product.id, quantity: 3, price: 10 }],
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(await getProductStock(product.id), 17, '15 → 17 (2 unidades voltam ao estoque)');
  } finally {
    await cleanupSale(saleId);
    await cleanupProduct(product.id);
  }
});

test('F6 — edição de venda: troca do produto A pelo produto B ajusta os dois estoques', async () => {
  const productA = await createTestProduct({ stock: 10, sellPrice: 5 });
  const productB = await createTestProduct({ stock: 10, sellPrice: 5 });
  const saleId = testId('sale');
  try {
    await checkoutSale(saleId, [{ productId: productA.id, quantity: 2, price: 5 }]);
    assert.equal(await getProductStock(productA.id), 8);
    assert.equal(await getProductStock(productB.id), 10);

    const res = await api('POST', `/api/sales/${saleId}/edit`, {
      items: [{ productId: productB.id, quantity: 2, price: 5 }],
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(await getProductStock(productA.id), 10, 'produto removido volta ao estoque original');
    assert.equal(await getProductStock(productB.id), 8, 'produto novo é descontado');
  } finally {
    await cleanupSale(saleId);
    await cleanupProduct(productA.id);
    await cleanupProduct(productB.id);
  }
});

test('F6 — edição de venda: remoção de todos os itens exclui a venda e restaura o estoque', async () => {
  const product = await createTestProduct({ stock: 10, sellPrice: 5 });
  const saleId = testId('sale');
  try {
    await checkoutSale(saleId, [{ productId: product.id, quantity: 4, price: 5 }]);
    assert.equal(await getProductStock(product.id), 6);

    const res = await api('POST', `/api/sales/${saleId}/edit`, { items: [] });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(res.json.deleted, true);
    assert.equal(await getProductStock(product.id), 10, 'estoque totalmente restaurado');

    const saleRow = await prisma.sale.findUnique({ where: { id: saleId } });
    assert.equal(saleRow, null, 'venda foi realmente excluída do banco');
  } finally {
    await cleanupProduct(product.id);
  }
});

test('F6 — edição de venda: remover todos os itens ainda lança a diferença de caixa (dinheiro devolvido)', async () => {
  // Regressão: o comportamento antigo (client-side) lançava a diferença de
  // caixa mesmo quando a venda ficava sem itens (saída = valor total
  // devolvido ao cliente); a primeira versão do endpoint atômico pulava
  // esse lançamento nesse caso específico.
  const product = await createTestProduct({ stock: 10, sellPrice: 5 });
  const saleId = testId('sale');
  const registerId = testId('register');
  try {
    await prisma.cashRegister.create({
      data: { id: registerId, openingBalance: 0, status: 'open', operatorId: 'test-user-stock-audit' },
    });
    const setup = await checkoutSale(saleId, [{ productId: product.id, quantity: 4, price: 5 }]);
    assert.equal(setup.total, 20);

    const res = await api('POST', `/api/sales/${saleId}/edit`, { items: [] });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(res.json.deleted, true);

    // Filtra pela venda: outros arquivos de teste rodam em paralelo com o mesmo
    // usuário e lançam no "caixa aberto do operador" — que, durante este
    // teste, é este caixa.
    const flows = await prisma.cashFlow.findMany({
      where: { registerId, description: { startsWith: `Ajuste Venda ${saleId.slice(-6)}` } },
    });
    assert.equal(flows.length, 1, 'lança um único ajuste de caixa para a venda removida');
    assert.equal(flows[0].type, 'out', 'saída, já que o valor total é devolvido ao cliente');
    assert.equal(flows[0].amount, 20);
  } finally {
    await prisma.cashFlow.deleteMany({ where: { registerId } });
    await prisma.cashRegister.delete({ where: { id: registerId } }).catch(() => {});
    await cleanupProduct(product.id);
  }
});

test('F6 — edição de venda: inclusão de um item novo desconta o estoque dele', async () => {
  const productA = await createTestProduct({ stock: 10, sellPrice: 5 });
  const productB = await createTestProduct({ stock: 10, sellPrice: 3 });
  const saleId = testId('sale');
  try {
    await checkoutSale(saleId, [{ productId: productA.id, quantity: 1, price: 5 }]);
    assert.equal(await getProductStock(productA.id), 9);

    const res = await api('POST', `/api/sales/${saleId}/edit`, {
      items: [
        { productId: productA.id, quantity: 1, price: 5 },
        { productId: productB.id, quantity: 2, price: 3 },
      ],
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(await getProductStock(productA.id), 9, 'produto original inalterado');
    assert.equal(await getProductStock(productB.id), 8, 'produto novo incluído é descontado');
    assert.equal(res.json.total, 11);
  } finally {
    await cleanupSale(saleId);
    await cleanupProduct(productA.id);
    await cleanupProduct(productB.id);
  }
});

test('F6 — edição de venda: estoque insuficiente rejeita a edição INTEIRA (atomicidade)', async () => {
  const product = await createTestProduct({ stock: 5, sellPrice: 10 });
  const saleId = testId('sale');
  try {
    await checkoutSale(saleId, [{ productId: product.id, quantity: 1, price: 10 }]);
    assert.equal(await getProductStock(product.id), 4);

    // Tenta aumentar para 100 unidades — muito além do estoque disponível
    const res = await api('POST', `/api/sales/${saleId}/edit`, {
      items: [{ productId: product.id, quantity: 100, price: 10 }],
    });
    assert.equal(res.status, 400);
    assert.match(res.json.error, /estoque insuficiente/i);

    // Nada deve ter mudado — nem o estoque, nem os itens da venda
    assert.equal(await getProductStock(product.id), 4, 'estoque não muda numa edição rejeitada');
    const items = await prisma.saleItem.findMany({ where: { saleId } });
    assert.equal(items.length, 1);
    assert.equal(Number(items[0].quantity), 1, 'item da venda continua com a quantidade original');
  } finally {
    await cleanupSale(saleId);
    await cleanupProduct(product.id);
  }
});

test('CONCORRÊNCIA — duas edições simultâneas e IDÊNTICAS da mesma venda aplicam o delta uma única vez', async () => {
  const product = await createTestProduct({ stock: 20, sellPrice: 10 });
  const saleId = testId('sale');
  try {
    await checkoutSale(saleId, [{ productId: product.id, quantity: 3, price: 10 }]);
    assert.equal(await getProductStock(product.id), 17);

    const editBody = { items: [{ productId: product.id, quantity: 5, price: 10 }] };
    const [r1, r2] = await Promise.all([
      api('POST', `/api/sales/${saleId}/edit`, editBody),
      api('POST', `/api/sales/${saleId}/edit`, editBody),
    ]);

    assert.equal(r1.status, 200, JSON.stringify(r1.json));
    assert.equal(r2.status, 200, JSON.stringify(r2.json));
    // Delta de +2 aplicado uma única vez: 17 → 15, nunca 13 (aplicado 2x)
    assert.equal(await getProductStock(product.id), 15, 'delta aplicado uma única vez apesar da corrida');

    const items = await prisma.saleItem.findMany({ where: { saleId } });
    assert.equal(items.length, 1, 'sem itens duplicados na venda');
    assert.equal(Number(items[0].quantity), 5);
  } finally {
    await cleanupSale(saleId);
    await cleanupProduct(product.id);
  }
});

test('F14 — editar a quantidade de um KIT ajusta os componentes, não o kit em si', async () => {
  const comp = await createTestProduct({ stock: 20, sellPrice: 5 });
  const kit = await createKitProduct([{ productId: comp.id, quantity: 2 }], { stock: 0, sellPrice: 10 });
  const saleId = testId('sale');
  try {
    await checkoutSale(saleId, [{ productId: kit.id, quantity: 1, price: 10 }]);
    assert.equal(await getProductStock(comp.id), 18, '20 - 2 (1 kit × 2 por kit)');

    const res = await api('POST', `/api/sales/${saleId}/edit`, {
      items: [{ productId: kit.id, quantity: 3, price: 10 }],
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(await getProductStock(comp.id), 14, '20 - 6 (3 kits × 2 por kit)');
    assert.equal(await getProductStock(kit.id), 0, 'estoque do kit em si nunca muda');
  } finally {
    await cleanupSale(saleId);
    await cleanupProduct(kit.id);
    await cleanupProduct(comp.id);
  }
});
