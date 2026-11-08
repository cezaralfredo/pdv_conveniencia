// Sinal de pedido (nov/2026): pedido de R$ 100 com sinal de R$ 64 em
// dinheiro recebido num caixa (A) e finalizado com R$ 36 no Pix em outro
// caixa (B). Antes o sinal era estornado e a venda inteira caía como "Pix
// R$ 100" no caixa B — gaveta do A sem os R$ 64 e caixa B contando dinheiro
// que nunca recebeu. Agora cada caixa conta só o que recebeu, na forma certa.
//
// Requer DATABASE_URL de um banco de TESTE isolado (ver _testHarness.js).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  api, startTestServer, stopTestServer, testId,
  createTestProduct, cleanupProduct, createTestPresale, cleanupPresale, cleanupSale,
} from './_testHarness.js';
import prisma from '../db/client.js';

before(async () => { await startTestServer(); });
after(async () => { await stopTestServer(); });

test('sinal de pedido: cada caixa conta o que recebeu, na forma em que recebeu', async () => {
  const product = await createTestProduct({ stock: 20, sellPrice: 10 });
  const presale = await createTestPresale([{ productId: product.id, quantity: 10, unitPrice: 10 }]);
  const regA = testId('regA');
  const regB = testId('regB');
  const saleId = testId('sale');
  const depositId = testId('cf');
  try {
    await prisma.cashRegister.createMany({ data: [
      { id: regA, openingBalance: 0, status: 'open' },
      { id: regB, openingBalance: 0, status: 'open' },
    ] });
    // Sinal recebido no caixa A ("Receber" em Pedidos)
    await prisma.cashFlow.create({ data: {
      id: depositId, type: 'in', amount: 64, description: 'Pagamento Parcial Pedido #1',
      registerId: regA, paymentMethod: 'Dinheiro', orderId: presale.id,
    } });

    // Finaliza no caixa B pagando o restante no Pix (como o PDV envia)
    const res = await api('POST', '/api/checkout', {
      sale: {
        id: saleId, total: 100, paymentMethod: 'Pix', registerId: regB, presaleId: presale.id,
        items: [{ productId: product.id, quantity: 10, price: 10 }],
      },
      stockChanges: [{ productId: product.id, delta: 10 }],
      cashFlowEntries: [{ id: testId('cf'), type: 'in', amount: 36, description: 'Venda - Pix', registerId: regB }],
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));

    const sale = await prisma.sale.findUnique({ where: { id: saleId } });
    assert.equal(sale.total, 100, 'venda continua com o valor cheio');
    assert.equal(sale.prepaidAmount, 64, 'sinal registrado na venda');
    const deposit = await prisma.cashFlow.findUnique({ where: { id: depositId } });
    assert.equal(deposit.voided, false, 'sinal NÃO é mais estornado');

    const closeB = await api('POST', `/api/cashRegister/${regB}/close`, { countedCash: 0 });
    assert.equal(closeB.status, 200, JSON.stringify(closeB.json));
    const snapB = (await prisma.cashRegister.findUnique({ where: { id: regB } })).closingSnapshot;
    assert.equal(snapB.byPaymentMethod.pix, 36, 'caixa B: só os R$ 36 do Pix');
    assert.equal(snapB.byPaymentMethod.dinheiro, 0);
    assert.equal(snapB.totalIn, 36);
    assert.equal(snapB.expectedCash, 0);

    const closeA = await api('POST', `/api/cashRegister/${regA}/close`, { countedCash: 64 });
    assert.equal(closeA.status, 200, JSON.stringify(closeA.json));
    const snapA = (await prisma.cashRegister.findUnique({ where: { id: regA } })).closingSnapshot;
    assert.equal(snapA.byPaymentMethod.dinheiro, 64, 'caixa A: os R$ 64 do sinal em dinheiro');
    assert.equal(snapA.totalIn, 64);
    assert.equal(snapA.expectedCash, 64);
    assert.equal(snapA.cashDifference, 0);
  } finally {
    await cleanupSale(saleId).catch(() => {});
    await prisma.cashFlow.deleteMany({ where: { registerId: { in: [regA, regB] } } }).catch(() => {});
    await prisma.cashRegister.deleteMany({ where: { id: { in: [regA, regB] } } }).catch(() => {});
    await cleanupPresale(presale.id).catch(() => {});
    await cleanupProduct(product.id).catch(() => {});
  }
});

test('sinal no mesmo caixa: dinheiro do sinal + Pix do restante', async () => {
  const product = await createTestProduct({ stock: 20, sellPrice: 10 });
  const presale = await createTestPresale([{ productId: product.id, quantity: 10, unitPrice: 10 }]);
  const reg = testId('reg');
  const saleId = testId('sale');
  try {
    await prisma.cashRegister.create({ data: { id: reg, openingBalance: 50, status: 'open' } });
    await prisma.cashFlow.create({ data: {
      id: testId('cf'), type: 'in', amount: 64, description: 'Pagamento Parcial Pedido #1',
      registerId: reg, paymentMethod: 'Dinheiro', orderId: presale.id,
    } });
    const res = await api('POST', '/api/checkout', {
      sale: {
        id: saleId, total: 100, paymentMethod: 'Pix', registerId: reg, presaleId: presale.id,
        items: [{ productId: product.id, quantity: 10, price: 10 }],
      },
      stockChanges: [{ productId: product.id, delta: 10 }],
      cashFlowEntries: [{ id: testId('cf'), type: 'in', amount: 36, description: 'Venda - Pix', registerId: reg }],
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));

    const close = await api('POST', `/api/cashRegister/${reg}/close`, { countedCash: 114 });
    assert.equal(close.status, 200, JSON.stringify(close.json));
    const snap = (await prisma.cashRegister.findUnique({ where: { id: reg } })).closingSnapshot;
    assert.equal(snap.byPaymentMethod.pix, 36);
    assert.equal(snap.byPaymentMethod.dinheiro, 64);
    assert.equal(snap.totalIn, 100, 'total = valor do pedido, sem contar 2x');
    assert.equal(snap.expectedCash, 114, 'gaveta = 50 inicial + 64 do sinal');
    assert.equal(snap.cashDifference, 0);
  } finally {
    await cleanupSale(saleId).catch(() => {});
    await prisma.cashFlow.deleteMany({ where: { registerId: reg } }).catch(() => {});
    await prisma.cashRegister.deleteMany({ where: { id: reg } }).catch(() => {});
    await cleanupPresale(presale.id).catch(() => {});
    await cleanupProduct(product.id).catch(() => {});
  }
});
