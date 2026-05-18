import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateWeightedPrice, resolveWeightedSale, formatWeightLabel } from './weight';

test('calcula valor corretamente a partir de gramas', () => {
  assert.equal(calculateWeightedPrice(32.9, 500), 16.45);
  assert.equal(calculateWeightedPrice(19.99, 250), 5);
});

test('resolve venda por gramas com arredondamento correto', () => {
  const result = resolveWeightedSale({
    mode: 'grams',
    gramsInput: '375',
    pricePerKg: 45.9,
    availableStockKg: 10,
  });

  assert.equal(result.weightGrams, 375);
  assert.equal(result.quantityKg, 0.375);
  assert.equal(result.totalPrice, 17.21);
  assert.equal(result.incrementGrams, 375);
});

test('resolve venda por pacotes com peso configurado', () => {
  const result = resolveWeightedSale({
    mode: 'package',
    packageCountInput: '3',
    packageWeightGrams: 250,
    pricePerKg: 29.9,
    availableStockKg: 5,
  });

  assert.equal(result.weightGrams, 750);
  assert.equal(result.quantityKg, 0.75);
  assert.equal(result.totalPrice, 22.42);
  assert.equal(result.packageCount, 3);
});

test('bloqueia peso invalido', () => {
  assert.throws(() => resolveWeightedSale({
    mode: 'grams',
    gramsInput: '0',
    pricePerKg: 30,
    availableStockKg: 5,
  }), /Peso invalido/);
});

test('bloqueia quando excede estoque', () => {
  assert.throws(() => resolveWeightedSale({
    mode: 'grams',
    gramsInput: '2500',
    pricePerKg: 18,
    availableStockKg: 2,
  }), /estoque/);
});

test('formata peso para exibicao', () => {
  assert.equal(formatWeightLabel(250), '250 g');
  assert.equal(formatWeightLabel(1250), '1,25 kg');
});
