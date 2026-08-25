// Testes da Correção 3 (Sprint 1 da auditoria do PDV) — desconto acima do
// limite e preço manual fora da camada exigem um token de autorização REAL
// (nunca aceitos só porque o cliente afirma ter obtido aprovação).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  discountExceedsThreshold,
  officialPriceForMode,
  priceDeviatesFromOfficial,
  assertOverridesAuthorized,
  resolveSaleEditAuthorization,
} from './priceAuth.js';

// ---------------------------------------------------------------------------
// discountExceedsThreshold
// ---------------------------------------------------------------------------

test('desconto: sem limite configurado, trava desligada por padrão', () => {
  assert.equal(discountExceedsThreshold(100, 200, null), false);
  assert.equal(discountExceedsThreshold(100, 200, {}), false);
  assert.equal(discountExceedsThreshold(100, 200, { discountAuthThresholdValue: 0 }), false);
});

test('desconto normal (abaixo do limite) passa sem exigir nada', () => {
  const settings = { discountAuthThresholdType: 'percent', discountAuthThresholdValue: 10 };
  // desconto de 5 em subtotal de 200 = 2,5% — abaixo dos 10% configurados
  assert.equal(discountExceedsThreshold(5, 200, settings), false);
});

test('desconto acima do limite percentual precisa de autorização', () => {
  const settings = { discountAuthThresholdType: 'percent', discountAuthThresholdValue: 10 };
  // 30 em 200 = 15% — acima dos 10%
  assert.equal(discountExceedsThreshold(30, 200, settings), true);
});

test('desconto acima do limite fixo (R$) precisa de autorização', () => {
  const settings = { discountAuthThresholdType: 'fixed', discountAuthThresholdValue: 20 };
  assert.equal(discountExceedsThreshold(25, 1000, settings), true);
  assert.equal(discountExceedsThreshold(15, 1000, settings), false);
});

// ---------------------------------------------------------------------------
// officialPriceForMode / priceDeviatesFromOfficial
// ---------------------------------------------------------------------------

const produto = {
  id: 'p1',
  sellPrice: 8.0,
  wholesalePrice: 6.5,
  atacarejoPrice: 5.9,
  boxPrice: 96.0,
  boxQuantity: 12,
};

test('officialPriceForMode — varejo, atacado e caixa (dividido pela quantidade)', () => {
  assert.equal(officialPriceForMode(produto, 'unit'), 8.0);
  assert.equal(officialPriceForMode(produto, 'wholesale'), 6.5);
  assert.equal(officialPriceForMode(produto, 'box'), 8.0); // 96 / 12
});

test('preço igual ao oficial: não é desvio', () => {
  assert.equal(priceDeviatesFromOfficial(6.5, 6.5), false);
});

test('diferença pequena por arredondamento não conta como desvio', () => {
  assert.equal(priceDeviatesFromOfficial(6.500001, 6.5), false);
  assert.equal(priceDeviatesFromOfficial(6.505, 6.5), false); // 0,005 de diferença, dentro da tolerância de 0,01
});

test('preço menor que o oficial exige autorização', () => {
  assert.equal(priceDeviatesFromOfficial(5.0, 8.0), true);
});

test('preço maior que o oficial também exige autorização', () => {
  assert.equal(priceDeviatesFromOfficial(9.5, 8.0), true);
});

// ---------------------------------------------------------------------------
// assertOverridesAuthorized — cenários pedidos: normal / aprovado / negado /
// bypass pelo frontend
// ---------------------------------------------------------------------------

const settingsComLimite = { discountAuthThresholdType: 'percent', discountAuthThresholdValue: 10 };
const productsById = new Map([[produto.id, produto]]);

// Fake consumeToken: simula o Map real de overrideAuth.js sem depender dele
function fakeTokenStore(validTokens) {
  return (token, expectedType) => {
    const entry = validTokens[token];
    if (!entry) return null;
    if (expectedType && entry.type !== expectedType) return null;
    delete validTokens[token]; // uso único
    return entry;
  };
}

test('desconto normal (abaixo do limite): passa sem exigir token', () => {
  const sale = { id: 's1', discount: 5 };
  const saleItems = [{ productId: produto.id, price: 8.0, quantity: 25 }]; // subtotal 200
  const applied = assertOverridesAuthorized({
    sale, saleItems, productsById, settings: settingsComLimite,
    consumeToken: () => { throw new Error('não deveria precisar consumir token'); },
  });
  assert.deepEqual(applied, []);
});

test('desconto com gerente aprovado: token válido é aceito e a ação é registrada', () => {
  const sale = { id: 's2', discount: 30, discountOverrideToken: 'tok-123' };
  const saleItems = [{ productId: produto.id, price: 8.0, quantity: 25 }]; // subtotal 200 → 15%
  const consumeToken = fakeTokenStore({
    'tok-123': { type: 'discount', requesterId: 'u1', requesterUsername: 'caixa1', authorizerId: 'u9', authorizerName: 'Gerente Ana', method: 'user_password', reason: 'Cliente fiel' },
  });

  const applied = assertOverridesAuthorized({ sale, saleItems, productsById, settings: settingsComLimite, consumeToken });

  assert.equal(applied.length, 1);
  assert.equal(applied[0].type, 'discount');
  assert.equal(applied[0].newValue.discount, 30);
  assert.equal(applied[0].authorizerName, 'Gerente Ana');
});

test('desconto negado: sem token nenhum, a venda é rejeitada', () => {
  const sale = { id: 's3', discount: 30 }; // sem discountOverrideToken
  const saleItems = [{ productId: produto.id, price: 8.0, quantity: 25 }];
  assert.throws(
    () => assertOverridesAuthorized({ sale, saleItems, productsById, settings: settingsComLimite, consumeToken: () => null }),
    /exige autorização de gerente/
  );
});

test('tentativa de bypass pelo frontend: token inventado/inválido é rejeitado', () => {
  const sale = { id: 's4', discount: 30, discountOverrideToken: 'token-forjado-pelo-cliente' };
  const saleItems = [{ productId: produto.id, price: 8.0, quantity: 25 }];
  // consumeToken real nunca reconheceria um token que o servidor não emitiu
  const consumeToken = fakeTokenStore({}); // Map vazio — nenhum token é válido
  assert.throws(
    () => assertOverridesAuthorized({ sale, saleItems, productsById, settings: settingsComLimite, consumeToken }),
    /exige autorização de gerente/
  );
});

test('bypass: token de tipo errado (emitido pra desconto, usado pra preço manual) é rejeitado', () => {
  const sale = { id: 's5', discount: 0 };
  const saleItems = [{ productId: produto.id, price: 5.0, quantity: 1, name: 'Refri', priceOverride: { mode: 'unit' }, overrideAuthToken: 'tok-discount-only' }];
  const consumeToken = fakeTokenStore({
    'tok-discount-only': { type: 'discount', requesterId: 'u1', requesterUsername: 'caixa1' },
  });
  assert.throws(
    () => assertOverridesAuthorized({ sale, saleItems, productsById, settings: settingsComLimite, consumeToken }),
    /Preço manual.*exige autorização/
  );
});

test('preço manual aprovado: token válido do tipo certo é aceito', () => {
  const sale = { id: 's6', discount: 0 };
  const saleItems = [{ productId: produto.id, price: 5.0, quantity: 3, name: 'Refri', priceOverride: { mode: 'unit' }, overrideAuthToken: 'tok-price-1' }];
  const consumeToken = fakeTokenStore({
    'tok-price-1': { type: 'manualPrice', requesterId: 'u1', requesterUsername: 'caixa1', authorizerId: 'u9', authorizerName: 'Gerente Ana', method: 'manager_password', reason: 'Produto avariado' },
  });

  const applied = assertOverridesAuthorized({ sale, saleItems, productsById, settings: settingsComLimite, consumeToken });

  assert.equal(applied.length, 1);
  assert.equal(applied[0].type, 'manualPrice');
  assert.equal(applied[0].oldValue.price, 8.0);
  assert.equal(applied[0].newValue.price, 5.0);
});

test('preço manual rejeitado: sem token, a venda é rejeitada', () => {
  const sale = { id: 's7', discount: 0 };
  const saleItems = [{ productId: produto.id, price: 5.0, quantity: 3, name: 'Refri', priceOverride: { mode: 'unit' } }]; // sem overrideAuthToken
  assert.throws(
    () => assertOverridesAuthorized({ sale, saleItems, productsById, settings: settingsComLimite, consumeToken: () => null }),
    /Preço manual.*exige autorização/
  );
});

test('preço manual: diferença por arredondamento não bloqueia', () => {
  const sale = { id: 's8', discount: 0 };
  const saleItems = [{ productId: produto.id, price: 8.005, quantity: 1, name: 'Refri', priceOverride: { mode: 'unit' } }]; // sem token — mas não precisa, é o mesmo preço
  const applied = assertOverridesAuthorized({
    sale, saleItems, productsById, settings: settingsComLimite,
    consumeToken: () => { throw new Error('não deveria precisar consumir token'); },
  });
  assert.deepEqual(applied, []);
});

test('item sem marcação de preço manual nunca é checado (fluxo normal do PDV)', () => {
  const sale = { id: 's9', discount: 0 };
  const saleItems = [{ productId: produto.id, price: 999, quantity: 1 }]; // preço "estranho" mas sem priceOverride — não é papel desta checagem
  const applied = assertOverridesAuthorized({
    sale, saleItems, productsById, settings: settingsComLimite,
    consumeToken: () => { throw new Error('não deveria precisar consumir token'); },
  });
  assert.deepEqual(applied, []);
});

// ---------------------------------------------------------------------------
// resolveSaleEditAuthorization — extensão da Correção 3 pra PUT /api/sale/:id
// (edição de venda), o outro caminho que grava discount/preço de item fora
// do checkout. Cenários pedidos: desconto sem token, preço sem token, com
// token válido, e edição não-financeira continuando normal mesmo numa
// venda que já tem desconto acima do limite.
// ---------------------------------------------------------------------------

test('edição de venda: aumentar o desconto para acima do limite sem token é rejeitada', () => {
  assert.throws(
    () => resolveSaleEditAuthorization({
      id: 'sale-1',
      cleanDiscount: 30, // era 0 — mudou pra 15% do subtotal de 200, acima dos 10%
      discountOverrideToken: undefined,
      hasSubItemsPayload: false,
      rawItems: [{ productId: produto.id, unitPrice: 8.0, quantity: 25 }],
      existingDiscount: 0,
      existingItemsById: new Map(),
      productsById,
      settings: settingsComLimite,
      consumeToken: () => null,
    }),
    /exige autorização de gerente/
  );
});

test('edição de venda: alterar o preço de um item pra fora da camada sem token é rejeitada', () => {
  const itemId = 'item-1';
  assert.throws(
    () => resolveSaleEditAuthorization({
      id: 'sale-2',
      cleanDiscount: 0,
      discountOverrideToken: undefined,
      hasSubItemsPayload: true,
      rawItems: [{ id: itemId, productId: produto.id, unitPrice: 5.0, quantity: 1, name: 'Refri' }], // era 8.0
      existingDiscount: 0,
      existingItemsById: new Map([[itemId, 8.0]]),
      productsById,
      settings: settingsComLimite,
      consumeToken: () => null,
    }),
    /Preço manual.*exige autorização/
  );
});

test('edição de venda: desconto e preço com token válido são aplicados e retornados', () => {
  const itemId = 'item-2';
  const consumeToken = fakeTokenStore({
    'tok-discount': { type: 'discount', requesterId: 'u1', requesterUsername: 'caixa1', authorizerId: 'u9', authorizerName: 'Gerente Ana' },
    'tok-price': { type: 'manualPrice', requesterId: 'u1', requesterUsername: 'caixa1', authorizerId: 'u9', authorizerName: 'Gerente Ana' },
  });

  const applied = resolveSaleEditAuthorization({
    id: 'sale-3',
    cleanDiscount: 30,
    discountOverrideToken: 'tok-discount',
    hasSubItemsPayload: true,
    rawItems: [{ id: itemId, productId: produto.id, unitPrice: 5.0, quantity: 1, name: 'Refri', overrideAuthToken: 'tok-price' }],
    existingDiscount: 0,
    existingItemsById: new Map([[itemId, 8.0]]),
    productsById,
    settings: settingsComLimite,
    consumeToken,
  });

  assert.equal(applied.length, 2);
  assert.ok(applied.some(a => a.type === 'discount'));
  assert.ok(applied.some(a => a.type === 'manualPrice'));
});

test('edição de venda: campo não financeiro (ex.: forma de pagamento) não exige autorização mesmo com desconto já acima do limite', () => {
  // Venda já tem 30 de desconto (acima do limite) persistido de antes —
  // reenviar o MESMO desconto e sem tocar nos itens nunca deve pedir senha
  // de novo, senão qualquer edição de uma venda antiga travaria.
  const applied = resolveSaleEditAuthorization({
    id: 'sale-4',
    cleanDiscount: 30, // igual ao que já estava
    discountOverrideToken: undefined,
    hasSubItemsPayload: false, // payload não trouxe itens — edição não tocou neles
    rawItems: [{ productId: produto.id, unitPrice: 8.0, quantity: 25 }], // itens vindos do banco, sem id
    existingDiscount: 30,
    existingItemsById: new Map(),
    productsById,
    settings: settingsComLimite,
    consumeToken: () => { throw new Error('não deveria precisar consumir token'); },
  });

  assert.deepEqual(applied, []);
});

test('edição de venda: venda nova (upsert-create) sempre conta como desconto mudou', () => {
  assert.throws(
    () => resolveSaleEditAuthorization({
      id: 'sale-nova',
      cleanDiscount: 30,
      discountOverrideToken: undefined,
      hasSubItemsPayload: true,
      rawItems: [{ productId: produto.id, unitPrice: 8.0, quantity: 25 }],
      existingDiscount: null, // venda ainda não existe
      existingItemsById: new Map(),
      productsById,
      settings: settingsComLimite,
      consumeToken: () => null,
    }),
    /exige autorização de gerente/
  );
});
