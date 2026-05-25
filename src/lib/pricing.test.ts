import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveUnitPriceTier,
  getDefaultPrice,
  calculatePrice,
  applyUnitPriceRules,
  calcWeightedAvgCost,
  type ProductPricingData,
  type CartItemForPricing,
} from './pricing';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

// 1. Cerveja — venda por unidade, sem promoção, sem atacado configurado
const cerveja: ProductPricingData = {
  id: 'cerveja-01',
  sellPrice: 5.5,
};

// 2. Caixa de cerveja — fardo com 24 unidades
const caixaCerveja: ProductPricingData = {
  id: 'cerveja-01',
  sellPrice: 5.5,
  boxPrice: 110.0,        // fardo: R$110 pela caixa de 24
  wholesaleBoxPrice: 96.0,
  boxQuantity: 24,
  boxType: 'fardo',
};

// 3. Refrigerante atacado — troca automática de tier
const refri: ProductPricingData = {
  id: 'refri-01',
  sellPrice: 8.0,
  wholesalePrice: 6.5,    // atacado: R$6,50 a partir de 6 un
  wholesaleMinQty: 6,
  atacarejoPrice: 5.9,    // atacarejo: R$5,90 a partir de 12 un
  atacarejoMinQty: 12,
};

// 4. Produto em promoção
const promo: ProductPricingData = {
  id: 'promo-01',
  sellPrice: 12.0,
  promoPrice: 9.9,
  promoActive: true,
};

// 5. Linguiça — produto pesável (por kg)
const linguica: ProductPricingData = {
  id: 'linguica-01',
  sellPrice: 0,           // não vendida por unidade
  isWeighted: true,
  pricePerKg: 28.0,
  packageWeightGrams: 5000,
};

// 6. Produto sem estoque (pricing não verifica estoque — deve retornar preço normalmente)
const semEstoque: ProductPricingData = {
  id: 'sem-estoque-01',
  sellPrice: 15.0,
  wholesalePrice: 12.0,
  wholesaleMinQty: 4,
};

// 7. Kit / Combo
const kitBebidas: ProductPricingData = {
  id: 'kit-01',
  sellPrice: 25.0,   // preço varejo sem kit
  kitPrice: 22.0,    // preço do kit
  isKit: true,
};

// 8. Produto iFood
const ifoodProd: ProductPricingData = {
  id: 'ifood-01',
  sellPrice: 10.0,
  ifoodPrice: 11.5,   // preço maior no iFood (absorve comissão)
  ifoodCommission: 12,
};

// ---------------------------------------------------------------------------
// resolveUnitPriceTier
// ---------------------------------------------------------------------------

test('cerveja — varejo padrão (sem tiers configurados)', () => {
  const r = resolveUnitPriceTier(cerveja, 1);
  assert.equal(r.mode, 'unit');
  assert.equal(r.price, 5.5);
  assert.equal(r.isWholesale, false);
  assert.equal(r.isAtacarejo, false);
});

test('cerveja — aumentar qty não muda tier (sem qty mínima)', () => {
  const r = resolveUnitPriceTier(cerveja, 100);
  assert.equal(r.mode, 'unit');
  assert.equal(r.price, 5.5);
});

test('refri — abaixo do mínimo atacado → varejo', () => {
  const r = resolveUnitPriceTier(refri, 5);
  assert.equal(r.mode, 'unit');
  assert.equal(r.price, 8.0);
});

test('refri — atinge atacado (qty = 6)', () => {
  const r = resolveUnitPriceTier(refri, 6);
  assert.equal(r.mode, 'wholesale');
  assert.equal(r.price, 6.5);
  assert.equal(r.isWholesale, true);
});

test('refri — atinge atacarejo (qty = 12)', () => {
  // Atacarejo tem minQty maior; atacado tem prioridade mais alta
  // Mas wholesaleMinQty=6 é atingido por qualquer qty >= 6;
  // atacarejoMinQty=12 precisaria ser verificado separado.
  // Neste caso atacado é ativado antes (prioridade 1)
  const r = resolveUnitPriceTier(refri, 12);
  assert.equal(r.mode, 'wholesale');  // atacado tem prioridade sobre atacarejo
  assert.equal(r.price, 6.5);
});

// Produto apenas com atacarejo (sem atacado)
const apenasAtacarejo: ProductPricingData = {
  id: 'atac-01',
  sellPrice: 8.0,
  atacarejoPrice: 5.9,
  atacarejoMinQty: 10,
};

test('atacarejo — qty abaixo do limiar → varejo', () => {
  assert.equal(resolveUnitPriceTier(apenasAtacarejo, 9).mode, 'unit');
});

test('atacarejo — qty no limiar exato → atacarejo', () => {
  const r = resolveUnitPriceTier(apenasAtacarejo, 10);
  assert.equal(r.mode, 'atacarejo');
  assert.equal(r.price, 5.9);
  assert.equal(r.isAtacarejo, true);
});

test('promoção — ativa sobrescreve varejo', () => {
  const r = resolveUnitPriceTier(promo, 1);
  assert.equal(r.mode, 'promo');
  assert.equal(r.price, 9.9);
});

test('promoção — atacado por qty tem prioridade sobre promoção', () => {
  const promoComAtacado: ProductPricingData = {
    id: 'p',
    sellPrice: 10,
    promoPrice: 8,
    promoActive: true,
    wholesalePrice: 7,
    wholesaleMinQty: 5,
  };
  // 6 un: atacado ativo (prioridade 1)
  const r = resolveUnitPriceTier(promoComAtacado, 6);
  assert.equal(r.mode, 'wholesale');
  assert.equal(r.price, 7);
});

// ---------------------------------------------------------------------------
// getDefaultPrice
// ---------------------------------------------------------------------------

test('getDefaultPrice — cerveja → sellPrice', () => {
  assert.equal(getDefaultPrice(cerveja), 5.5);
});

test('getDefaultPrice — promoção ativa → promoPrice', () => {
  assert.equal(getDefaultPrice(promo), 9.9);
});

test('getDefaultPrice — linguiça (pesável) → pricePerKg', () => {
  assert.equal(getDefaultPrice(linguica), 28.0);
});

test('getDefaultPrice — pesável com promoção → promoPrice', () => {
  const linguicaPromo: ProductPricingData = {
    ...linguica,
    promoPrice: 24.0,
    promoActive: true,
  };
  assert.equal(getDefaultPrice(linguicaPromo), 24.0);
});

test('getDefaultPrice — canal iFood usa ifoodPrice', () => {
  assert.equal(getDefaultPrice(ifoodProd, 'ifood'), 11.5);
});

test('getDefaultPrice — canal pos ignora ifoodPrice', () => {
  assert.equal(getDefaultPrice(ifoodProd, 'pos'), 10.0);
});

// ---------------------------------------------------------------------------
// calculatePrice
// ---------------------------------------------------------------------------

test('calculatePrice — sem mode, qty 1 → varejo cerveja', () => {
  const r = calculatePrice({ product: cerveja, quantity: 1 });
  assert.equal(r.mode, 'unit');
  assert.equal(r.price, 5.5);
});

test('calculatePrice — mode box → boxPrice da caixa', () => {
  const r = calculatePrice({ product: caixaCerveja, quantity: 1, mode: 'box' });
  assert.equal(r.mode, 'box');
  assert.equal(r.price, 110.0);
  assert.equal(r.isWholesale, false);
});

test('calculatePrice — mode wholesaleBox → preço fardo atacado', () => {
  const r = calculatePrice({ product: caixaCerveja, quantity: 1, mode: 'wholesaleBox' });
  assert.equal(r.mode, 'wholesaleBox');
  assert.equal(r.price, 96.0);
  assert.equal(r.isWholesale, true);
});

test('calculatePrice — mode kit → kitPrice', () => {
  const r = calculatePrice({ product: kitBebidas, quantity: 1, mode: 'kit' });
  assert.equal(r.mode, 'kit');
  assert.equal(r.price, 22.0);
  assert.equal(r.isWholesale, true);
});

test('calculatePrice — mode weight → pricePerKg da linguiça', () => {
  const r = calculatePrice({ product: linguica, quantity: 0.5, mode: 'weight' });
  assert.equal(r.mode, 'weight');
  assert.equal(r.price, 28.0);
});

test('calculatePrice — atacado auto por qty', () => {
  const r = calculatePrice({ product: refri, quantity: 6 });
  assert.equal(r.mode, 'wholesale');
  assert.equal(r.price, 6.5);
});

test('calculatePrice — canal iFood retorna ifoodPrice', () => {
  const r = calculatePrice({ product: ifoodProd, quantity: 1, channel: 'ifood' });
  assert.equal(r.price, 11.5);
  assert.equal(r.mode, 'unit');
});

test('calculatePrice — produto sem estoque retorna preço normal (pricing não verifica estoque)', () => {
  // Stock check é responsabilidade do PDV, não do motor de preços
  const r = calculatePrice({ product: semEstoque, quantity: 10 });
  assert.equal(r.mode, 'wholesale');
  assert.equal(r.price, 12.0);
});

// ---------------------------------------------------------------------------
// applyUnitPriceRules
// ---------------------------------------------------------------------------

type TestItem = CartItemForPricing & { name: string };

const makeItem = (overrides: Partial<TestItem> & { productId: string; price: number; quantity: number; name: string }): TestItem => ({
  isBox: false,
  isKit: false,
  isWeighted: false,
  isWholesale: false,
  isAtacarejo: false,
  ...overrides,
});

test('applyUnitPriceRules — sem itens do produto: não altera carrinho', () => {
  const items = [makeItem({ productId: 'outro', price: 10, quantity: 2, name: 'Outro' })];
  const result = applyUnitPriceRules(items, refri);
  assert.deepEqual(result, items);
});

test('applyUnitPriceRules — 5 un varejo, abaixo do mínimo atacado → preço mantido', () => {
  const items = [makeItem({ productId: refri.id, price: 8.0, quantity: 5, name: 'Refri' })];
  const result = applyUnitPriceRules(items, refri);
  assert.equal(result[0].price, 8.0);
  assert.equal(result[0].isWholesale, false);
});

test('applyUnitPriceRules — 6 un varejo → sobe para atacado automaticamente', () => {
  const items = [makeItem({ productId: refri.id, price: 8.0, quantity: 6, name: 'Refri' })];
  const result = applyUnitPriceRules(items, refri);
  assert.equal(result[0].price, 6.5);
  assert.equal(result[0].isWholesale, true);
});

test('applyUnitPriceRules — itens distribuídos: 4 + 3 = 7 → atacado', () => {
  const items = [
    makeItem({ productId: refri.id, price: 8.0, quantity: 4, name: 'Refri-A' }),
    makeItem({ productId: refri.id, price: 8.0, quantity: 3, name: 'Refri-B' }),
  ];
  const result = applyUnitPriceRules(items, refri);
  // Ambos sobem para atacado; depois são merged porque têm mesmo preço+tipo
  assert.equal(result.length, 1);
  assert.equal(result[0].price, 6.5);
  assert.equal(result[0].quantity, 7);
});

test('applyUnitPriceRules — item de caixa NÃO é reavaliado', () => {
  const items = [
    makeItem({ productId: caixaCerveja.id, price: 110.0, quantity: 2, isBox: true, name: 'Caixa 24' }),
  ];
  const result = applyUnitPriceRules(items, caixaCerveja);
  assert.equal(result[0].price, 110.0); // preço intocado
});

test('applyUnitPriceRules — item de kit NÃO é reavaliado', () => {
  const items = [
    makeItem({ productId: kitBebidas.id, price: 22.0, quantity: 1, isKit: true, name: 'Kit' }),
  ];
  const result = applyUnitPriceRules(items, kitBebidas);
  assert.equal(result[0].price, 22.0);
});

test('applyUnitPriceRules — item pesável NÃO é reavaliado', () => {
  const items = [
    makeItem({ productId: linguica.id, price: 28.0, quantity: 1.5, isWeighted: true, name: 'Linguiça' }),
  ];
  const result = applyUnitPriceRules(items, linguica);
  assert.equal(result[0].price, 28.0);
});

test('applyUnitPriceRules — wholesale manual (minQty=0) NÃO é reavaliado', () => {
  const prodSemMinQty: ProductPricingData = {
    id: 'p2',
    sellPrice: 10,
    wholesalePrice: 8,
    wholesaleMinQty: 0, // manual — sem auto-switch
  };
  const items = [
    makeItem({ productId: 'p2', price: 8.0, quantity: 20, isWholesale: true, name: 'Prod' }),
  ];
  const result = applyUnitPriceRules(items, prodSemMinQty);
  assert.equal(result[0].price, 8.0); // mantém preço manual
});

test('applyUnitPriceRules — promoção: item ao varejo sobe para promo quando ativo', () => {
  const items = [makeItem({ productId: promo.id, price: 12.0, quantity: 1, name: 'Promo' })];
  const result = applyUnitPriceRules(items, promo);
  assert.equal(result[0].price, 9.9);
  assert.equal(result[0].isWholesale, false);
});

test('applyUnitPriceRules — preço fora dos tiers conhecidos NÃO é reavaliado (desconto manual)', () => {
  const items = [
    makeItem({ productId: refri.id, price: 7.0, quantity: 10, name: 'Refri-Desconto' }), // 7.0 não é sellPrice/wholesale/atacarejo
  ];
  const result = applyUnitPriceRules(items, refri);
  assert.equal(result[0].price, 7.0); // preço manual preservado
});

// ---------------------------------------------------------------------------
// calcWeightedAvgCost
// ---------------------------------------------------------------------------

test('calcWeightedAvgCost — primeira entrada (estoque 0) → custo da entrada', () => {
  // Produto novo, sem histórico. Custo médio = custo da entrada.
  assert.equal(calcWeightedAvgCost(0, 0, 100, 5.50), 5.50);
});

test('calcWeightedAvgCost — segunda entrada com custo diferente', () => {
  // 100 UN @ R$5,50 → custo médio R$5,50
  // Entra mais 50 UN @ R$6,00
  // Novo custo médio = (100×5,50 + 50×6,00) / 150 = (550 + 300) / 150 = 850/150 ≈ R$5,67
  assert.equal(calcWeightedAvgCost(100, 5.50, 50, 6.00), 5.67);
});

test('calcWeightedAvgCost — estoque zero entre entradas (clearance)', () => {
  // Estoque zerou (foi totalmente vendido). Nova entrada = novo custo médio.
  assert.equal(calcWeightedAvgCost(0, 5.50, 200, 4.80), 4.80);
});

test('calcWeightedAvgCost — entrada com custo igual ao atual', () => {
  // Custo não muda — ponderação resulta no mesmo valor
  assert.equal(calcWeightedAvgCost(100, 10.00, 50, 10.00), 10.00);
});

test('calcWeightedAvgCost — produto KG (linguiça 5 kg @ R$28,00/kg)', () => {
  // Estoque atual: 10 kg @ R$28,00/kg
  // Nova entrada: 5 kg @ R$30,00/kg
  // Novo custo médio = (10×28 + 5×30) / 15 = (280 + 150) / 15 = 430/15 ≈ R$28,67
  assert.equal(calcWeightedAvgCost(10, 28.00, 5, 30.00), 28.67);
});

test('calcWeightedAvgCost — produto ML (azeite 500 ml @ R$0,04/ml)', () => {
  // Estoque atual: 2000 ml @ R$0,04/ml
  // Nova entrada: 1000 ml @ R$0,05/ml
  // Novo custo médio = (2000×0,04 + 1000×0,05) / 3000 = (80 + 50) / 3000 ≈ R$0,04
  assert.equal(calcWeightedAvgCost(2000, 0.04, 1000, 0.05), 0.04);
});

test('calcWeightedAvgCost — arredondamento monetário (2 casas decimais)', () => {
  // Resultado fracionado deve arredondar corretamente
  // (50×3.00 + 50×3.01) / 100 = (150 + 150.5) / 100 = 300.5/100 = 3.005 → R$3,01 (arredondamento)
  // Na verdade: 300.5 / 100 = 3.005 → Math.round(3.005 * 100) / 100 = Math.round(300.5) / 100 = 301 / 100 = 3.01
  assert.equal(calcWeightedAvgCost(50, 3.00, 50, 3.01), 3.01);
});

test('calcWeightedAvgCost — custo inválido (0) retorna 0', () => {
  assert.equal(calcWeightedAvgCost(100, 5.00, 50, 0), 0);
});

test('calcWeightedAvgCost — quantidade inválida (0) retorna 0', () => {
  assert.equal(calcWeightedAvgCost(100, 5.00, 0, 6.00), 0);
});
