import test from 'node:test';
import assert from 'node:assert/strict';
import { returnableLines, pendingBottles, depositTotal, refundFor, bottleCount, loanPending, buildBottlesInfo, parseBottlesInfo, broughtFromBottlesInfo } from './bottles.js';

const products = new Map([
  ['skol', { id: 'skol', name: 'Skol Retornável 300ml', isReturnable: true, bottleDeposit: 1.5 }],
  ['brahma', { id: 'brahma', name: 'Brahma Litrão', isReturnable: true, bottleDeposit: 0 }],
  ['lata', { id: 'lata', name: 'Skol Lata', isReturnable: false, bottleDeposit: 2 }],
  ['kit', { id: 'kit', name: 'Kit', isReturnable: true, isKit: true, bottleDeposit: 1 }],
]);

test('returnableLines soma por produto, conta fardo em unidades e ignora não retornáveis', () => {
  const lines = returnableLines([
    { productId: 'skol', quantity: 12 },   // fardo de 12 já chega como 12 unidades
    { productId: 'skol', quantity: 11 },
    { productId: 'lata', quantity: 6 },
    { productId: 'kit', quantity: 1 },
    { productId: 'brahma', quantity: 2 },
    { productId: 'skol', quantity: 3, isWeighted: true },
    { productId: 'sumiu', quantity: 5 },
  ], products);
  assert.deepEqual(lines, [
    { productId: 'skol', productName: 'Skol Retornável 300ml', quantity: 23, depositPerUnit: 1.5 },
    { productId: 'brahma', productName: 'Brahma Litrão', quantity: 2, depositPerUnit: 0 },
  ]);
  assert.equal(bottleCount(lines), 25);
});

test('returnableLines aceita objeto como mapa de produtos', () => {
  const lines = returnableLines([{ productId: 'skol', quantity: 2 }], { skol: products.get('skol') });
  assert.equal(lines[0].quantity, 2);
});

test('pendingBottles: sem informação = trouxe todos; limita trazidos ao vendido', () => {
  const lines = [
    { productId: 'skol', productName: 'Skol', quantity: 23, depositPerUnit: 1.5 },
    { productId: 'brahma', productName: 'Brahma', quantity: 2, depositPerUnit: 0 },
  ];
  assert.deepEqual(pendingBottles(lines, {}), []);
  assert.deepEqual(pendingBottles(lines, { skol: 0 }), [{ ...lines[0], quantity: 23 }]);
  assert.deepEqual(pendingBottles(lines, { skol: 20, brahma: 99 }), [{ ...lines[0], quantity: 3 }]);
  assert.deepEqual(pendingBottles(lines, { skol: -4 }), [{ ...lines[0], quantity: 23 }]);
});

test('depositTotal multiplica pendentes pela caução e arredonda', () => {
  assert.equal(depositTotal([
    { productId: 'a', productName: 'A', quantity: 23, depositPerUnit: 1.5 },
    { productId: 'b', productName: 'B', quantity: 3, depositPerUnit: 0.1 },
  ]), 34.8);
  assert.equal(depositTotal([]), 0);
});

test('refundFor devolve só o que ainda está pendente', () => {
  const loan = { quantity: 23, returnedQty: 20, depositPerUnit: 1.5 };
  assert.equal(loanPending(loan), 3);
  assert.equal(refundFor(loan, 2), 3);
  assert.equal(refundFor(loan, 10), 4.5);
  assert.equal(refundFor({ quantity: 5, depositPerUnit: 0 }, 5), 0);
  assert.equal(refundFor(loan, -1), 0);
});

test('buildBottlesInfo/parseBottlesInfo guardam os cascos pendentes do pedido e voltam pro PDV', () => {
  const lines = returnableLines([
    { productId: 'skol', quantity: 12 },
    { productId: 'brahma', quantity: 2 },
  ], products);
  assert.equal(buildBottlesInfo(lines, {}), null); // sem marcar nada = trouxe todos

  const info = buildBottlesInfo(lines, { skol: 2, brahma: 0 }, { chargeDeposit: true, notes: '  volta sábado ' });
  assert.equal(info?.pendingCount, 12);
  assert.equal(info?.depositTotal, 15); // 10 × 1,50 (Brahma sem caução)
  assert.equal(info?.notes, 'volta sábado');
  assert.deepEqual(info?.lines.map(l => [l.productId, l.quantity, l.pending]), [['skol', 12, 10], ['brahma', 2, 2]]);

  // Caução desligada (ou fiado): cascos pendentes, caução zero
  assert.equal(buildBottlesInfo(lines, { skol: 2 }, { chargeDeposit: false })?.depositTotal, 0);
  assert.equal(buildBottlesInfo(lines, { skol: 2 }, { depositBlocked: true })?.depositTotal, 0);

  // Ida e volta pelo banco (string JSON) e restauração do "Trouxe"
  const parsed = parseBottlesInfo(JSON.stringify(info));
  assert.deepEqual(parsed, info);
  assert.deepEqual(broughtFromBottlesInfo(parsed), { skol: 2, brahma: 0 });

  // Lixo / sem pendência / caução maior que o possível
  assert.equal(parseBottlesInfo('não é json'), null);
  assert.equal(parseBottlesInfo({ lines: [{ productId: 'skol', quantity: 3, pending: 0 }] }), null);
  assert.equal(parseBottlesInfo({ lines: [{ productId: 'skol', quantity: 3, pending: 9, depositPerUnit: 1 }], depositTotal: 999 })?.depositTotal, 3);
});
