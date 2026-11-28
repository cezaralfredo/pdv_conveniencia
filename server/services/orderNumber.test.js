import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextOrderNumber, _resetOrderNumberCache } from './orderNumber.js';

// Prisma falso: o aggregate demora e devolve sempre o máximo "do banco".
const fakePrisma = (dbMax, delayMs = 5) => ({
  presale: { aggregate: () => new Promise(r => setTimeout(() => r({ _max: { orderNumber: dbMax } }), delayMs)) },
});

test('pedidos simultâneos recebem números diferentes', async () => {
  _resetOrderNumberCache();
  const p = fakePrisma(10);
  const nums = await Promise.all(Array.from({ length: 20 }, () => nextOrderNumber(p)));
  assert.equal(new Set(nums).size, 20);
  assert.equal(Math.min(...nums), 11);
});

test('segue o banco quando ele está à frente', async () => {
  _resetOrderNumberCache();
  assert.equal(await nextOrderNumber(fakePrisma(10)), 11);
  assert.equal(await nextOrderNumber(fakePrisma(50)), 51);
});

test('banco vazio começa no 1', async () => {
  _resetOrderNumberCache();
  assert.equal(await nextOrderNumber(fakePrisma(null)), 1);
});
