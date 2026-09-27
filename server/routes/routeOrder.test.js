// A ordem de registro das rotas no server.js importa: GET /api/products/:id
// (products.routes) engolia GET /api/products/stock-levels (stock.routes) —
// "stock-levels" virava um id, a rota respondia 404 e o PDV nunca via o
// estoque ajustado em outro terminal. O _testHarness registra na ordem certa
// por conta própria, então os testes de rota não pegavam o erro do server.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('server.js registra as rotas de estoque antes das de produtos', () => {
  const src = fs.readFileSync(path.resolve('server.js'), 'utf8');
  const stock = src.indexOf('registerStockRoutes(app');
  const products = src.indexOf('registerProductRoutes(app');
  assert.ok(stock > -1, 'registerStockRoutes não encontrado no server.js');
  assert.ok(products > -1, 'registerProductRoutes não encontrado no server.js');
  assert.ok(stock < products, 'registerStockRoutes precisa vir antes de registerProductRoutes');
});
