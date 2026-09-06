import test from 'node:test';
import assert from 'node:assert/strict';
import { addPOS2CartItem } from './pos2Cart';

const skol = { id: 'first', productId: 'skol', name: 'Skol', price: 3.5, quantity: 1, unit: 'UN', buyPriceAtSale: 2 };

test('duas inclusões da mesma Skol somam na linha original', () => {
  const original = [{ ...skol }];
  const result = addPOS2CartItem(original, { ...skol, id: 'second', quantity: 2 });
  assert.equal(result.items.length, 1);
  assert.equal(result.index, 0);
  assert.equal(result.items[0].id, 'first');
  assert.equal(result.items[0].quantity, 3);
  assert.equal(result.items[0].price * result.items[0].quantity, 10.5);
  assert.equal(original[0].quantity, 1);
});

test('preços diferentes permanecem em linhas separadas, sem reprecificar a venda', () => {
  const result = addPOS2CartItem([skol], { ...skol, id: 'retail', price: 3.99 });
  assert.equal(result.items.length, 2);
  assert.equal(result.index, 1);
  assert.equal(result.items[0].price, 3.5);
});

test('encontra o produto entre outras linhas e mantém a ordem', () => {
  const water = { ...skol, id: 'water', productId: 'water' };
  const result = addPOS2CartItem([water, skol], { ...skol, id: 'new' });
  assert.equal(result.index, 1);
  assert.equal(result.items[1].quantity, 2);
  assert.equal(result.items[0], water);
});

test('não mistura embalagens ou preços autorizados distintos', () => {
  assert.equal(addPOS2CartItem([skol], { ...skol, isBox: true, boxQuantity: 12 }).items.length, 2);
  assert.equal(addPOS2CartItem([skol], { ...skol, priceOverride: { mode: 'retail' } }).items.length, 2);
});
