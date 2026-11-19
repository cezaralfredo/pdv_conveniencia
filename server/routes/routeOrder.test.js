// A ordem de registro das rotas no server.js importa: GET /api/products/:id
// (products.routes) engolia GET /api/products/stock-levels (stock.routes) —
// "stock-levels" virava um id, a rota respondia 404 e o PDV nunca via o
// estoque ajustado em outro terminal. O _testHarness registra na ordem certa
// por conta própria, então os testes de rota não pegavam o erro do server.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('as rotas de estoque são registradas antes das de produtos', () => {
  const src = fs.readFileSync(path.resolve('server/routes/index.js'), 'utf8');
  const stock = src.indexOf('registerStockRoutes(app');
  const products = src.indexOf('registerProductRoutes(app');
  assert.ok(stock > -1, 'registerStockRoutes não encontrado em server/routes/index.js');
  assert.ok(products > -1, 'registerProductRoutes não encontrado em server/routes/index.js');
  assert.ok(stock < products, 'registerStockRoutes precisa vir antes de registerProductRoutes');
});

// Rotas dedicadas (configurações, caixa, vendas) precisam vir antes do CRUD
// genérico, que registra /api/<modelo>/:id e passaria por cima delas.
test('rotas dedicadas são registradas antes do CRUD genérico', () => {
  const src = fs.readFileSync(path.resolve('server/routes/index.js'), 'utf8');
  const crud = src.indexOf('registerCrudRoutes(app');
  for (const name of ['registerSettingsRoutes', 'registerCashFlowRoutes', 'registerSalesRoutes']) {
    const idx = src.indexOf(name + '(app');
    assert.ok(idx > -1 && idx < crud, name + ' precisa vir antes de registerCrudRoutes');
  }
});
