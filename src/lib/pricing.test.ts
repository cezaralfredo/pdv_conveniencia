import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveUnitPriceTier,
  getDefaultPrice,
  calculatePrice,
  applyUnitPriceRules,
  suggestBetterTier,
  applyTierSuggestion,
  calcWeightedAvgCost,
  calcSimulatorPrice,
  officialPriceForMode,
  priceDeviatesFromOfficial,
  discountExceedsThreshold,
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

test('applyUnitPriceRules — preço alterado (ex: 6.0 quando sellPrice é 4.0) é preservado mesmo com aumento de quantidade', () => {
  const items = [
    makeItem({ productId: refri.id, price: 6.0, quantity: 8, name: 'Refri Alterado' }),
  ];
  const result = applyUnitPriceRules(items, refri);
  assert.equal(result[0].price, 6.0); // Preço alterado pelo operador é preservado intacto
});

test('applyUnitPriceRules — item com overrideAuthToken é preservado mesmo que bata quantidade atacado', () => {
  const items = [
    makeItem({ productId: refri.id, price: 5.0, quantity: 10, name: 'Refri Autorizado', overrideAuthToken: 'token-123' }),
  ];
  const result = applyUnitPriceRules(items, refri);
  assert.equal(result[0].price, 5.0);
  assert.equal(result[0].overrideAuthToken, 'token-123');
});

test('applyUnitPriceRules — preferWholesale = true aplica preço de atacado direto para cliente atacado', () => {
  const items = [
    makeItem({ productId: refri.id, price: 8.0, quantity: 1, name: 'Refri Varejo' }),
  ];
  const result = applyUnitPriceRules(items, refri, true);
  assert.equal(result[0].price, 6.5);
  assert.equal(result[0].isWholesale, true);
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

// ---------------------------------------------------------------------------
// calcSimulatorPrice
// ---------------------------------------------------------------------------

// ── Markup ──────────────────────────────────────────────────────────────────

test('simulador markup 20% — Preço = Custo × 1,20', () => {
  // 10,00 × 1,20 = 12,00
  const r = calcSimulatorPrice(10, 20, 'markup');
  assert.ok(r !== null);
  assert.equal(r.price,     12.00);
  assert.equal(r.lucro,      2.00);
  assert.equal(r.margemReal, 16.7);   // 2/12 × 100 ≈ 16,7%
  assert.equal(r.markupReal, 20.0);   // 2/10 × 100 = 20%
  assert.equal(r.priceForInput, '12,00');
});

test('simulador markup 30% — Preço = Custo × 1,30', () => {
  // 10,00 × 1,30 = 13,00
  const r = calcSimulatorPrice(10, 30, 'markup');
  assert.ok(r !== null);
  assert.equal(r.price,     13.00);
  assert.equal(r.lucro,      3.00);
  assert.equal(r.margemReal, 23.1);   // 3/13 × 100 ≈ 23,1%
  assert.equal(r.markupReal, 30.0);
  assert.equal(r.priceForInput, '13,00');
});

test('simulador markup 40% — Preço = Custo × 1,40', () => {
  // 10,00 × 1,40 = 14,00
  const r = calcSimulatorPrice(10, 40, 'markup');
  assert.ok(r !== null);
  assert.equal(r.price,     14.00);
  assert.equal(r.lucro,      4.00);
  assert.equal(r.margemReal, 28.6);   // 4/14 × 100 ≈ 28,6%
  assert.equal(r.markupReal, 40.0);
  assert.equal(r.priceForInput, '14,00');
});

// ── Margem ───────────────────────────────────────────────────────────────────

test('simulador margem 20% — Preço = Custo ÷ 0,80', () => {
  // 10,00 ÷ 0,80 = 12,50
  const r = calcSimulatorPrice(10, 20, 'margem');
  assert.ok(r !== null);
  assert.equal(r.price,     12.50);
  assert.equal(r.lucro,      2.50);
  assert.equal(r.margemReal, 20.0);   // 2,50/12,50 = exato
  assert.equal(r.markupReal, 25.0);   // 2,50/10,00 = 25%
  assert.equal(r.priceForInput, '12,50');
});

test('simulador margem 30% — Preço = Custo ÷ 0,70', () => {
  // 10,00 ÷ 0,70 = 14,285… → arredonda para 14,29
  const r = calcSimulatorPrice(10, 30, 'margem');
  assert.ok(r !== null);
  assert.equal(r.price,     14.29);
  assert.equal(r.lucro,      4.29);
  assert.equal(r.margemReal, 30.0);   // 4,29/14,29 ≈ 30,0% após arredondamento
  assert.equal(r.markupReal, 42.9);   // 4,29/10 = 42,9%
  assert.equal(r.priceForInput, '14,29');
});

test('simulador margem 40% — Preço = Custo ÷ 0,60', () => {
  // 10,00 ÷ 0,60 = 16,666… → arredonda para 16,67
  const r = calcSimulatorPrice(10, 40, 'margem');
  assert.ok(r !== null);
  assert.equal(r.price,     16.67);
  assert.equal(r.lucro,      6.67);
  assert.equal(r.margemReal, 40.0);   // 6,67/16,67 ≈ 40,0% após arredondamento
  assert.equal(r.markupReal, 66.7);   // 6,67/10 = 66,7%
  assert.equal(r.priceForInput, '16,67');
});

// ── Entradas inválidas → null ────────────────────────────────────────────────

test('simulador — custo zero retorna null', () => {
  assert.equal(calcSimulatorPrice(0, 30, 'markup'), null);
  assert.equal(calcSimulatorPrice(0, 30, 'margem'), null);
});

test('simulador — custo negativo retorna null', () => {
  assert.equal(calcSimulatorPrice(-5, 30, 'markup'), null);
});

test('simulador — percentual zero retorna null', () => {
  assert.equal(calcSimulatorPrice(10, 0, 'markup'), null);
  assert.equal(calcSimulatorPrice(10, 0, 'margem'), null);
});

test('simulador — percentual negativo retorna null', () => {
  assert.equal(calcSimulatorPrice(10, -10, 'markup'), null);
});

test('simulador — margem 100% retorna null (divisão por zero)', () => {
  assert.equal(calcSimulatorPrice(10, 100, 'margem'), null);
});

test('simulador — margem > 100% retorna null', () => {
  assert.equal(calcSimulatorPrice(10, 150, 'margem'), null);
});

test('simulador — markup 100% é válido (dobra o preço)', () => {
  // markup 100%: Preço = 10 × 2 = 20,00
  const r = calcSimulatorPrice(10, 100, 'markup');
  assert.ok(r !== null);
  assert.equal(r.price,     20.00);
  assert.equal(r.lucro,     10.00);
  assert.equal(r.margemReal, 50.0);   // 10/20 = 50%
  assert.equal(r.markupReal, 100.0);
});

test('simulador — custo NaN retorna null', () => {
  assert.equal(calcSimulatorPrice(NaN, 30, 'markup'), null);
});

test('simulador — percentual Infinity retorna null', () => {
  assert.equal(calcSimulatorPrice(10, Infinity, 'markup'), null);
});

// ── Arredondamento monetário ─────────────────────────────────────────────────

test('simulador — arredondamento: custo 0,38 markup 20%', () => {
  // 0,38 × 1,20 = 0,456 → arredonda para 0,46
  // lucro = 0,46 − 0,38 = 0,08
  // margemReal = 0,08/0,46 ≈ 17,4%  (não 16,7% — preço arredondado altera o cálculo)
  // markupReal = 0,08/0,38 ≈ 21,1%  (não 20,0% — mesmo motivo)
  const r = calcSimulatorPrice(0.38, 20, 'markup');
  assert.ok(r !== null);
  assert.equal(r.price,     0.46);
  assert.equal(r.lucro,     0.08);
  assert.equal(r.margemReal, 17.4);
  assert.equal(r.markupReal, 21.1);
  assert.equal(r.priceForInput, '0,46');
});

test('simulador — arredondamento: custo 3,33 margem 33%', () => {
  // 3,33 ÷ 0,67 = 4,970…  → Math.round(497,01…) / 100 = 4,97
  // lucro = 4,97 − 3,33 = 1,64
  // margemReal = 1,64/4,97 ≈ 33,0%
  // markupReal = 1,64/3,33 ≈ 49,2%
  const r = calcSimulatorPrice(3.33, 33, 'margem');
  assert.ok(r !== null);
  assert.equal(r.price,     4.97);
  assert.equal(r.lucro,     1.64);
  assert.equal(r.margemReal, 33.0);
  assert.equal(r.markupReal, 49.2);
  assert.equal(r.priceForInput, '4,97');
});

// ── Aplicação do preço no campo sellPriceInput ───────────────────────────────

test('simulador — priceForInput usa vírgula como separador decimal', () => {
  const r = calcSimulatorPrice(10, 30, 'margem');
  assert.ok(r !== null);
  assert.ok(r.priceForInput.includes(','), 'deve usar vírgula como separador decimal');
  assert.ok(!r.priceForInput.includes('.'), 'não deve conter ponto como separador decimal');
});

test('simulador — priceForInput sempre tem exatamente 2 casas decimais', () => {
  // 10 × 1,20 = 12,00 — o zero da segunda casa decimal deve aparecer
  const r = calcSimulatorPrice(10, 20, 'markup');
  assert.ok(r !== null);
  const partes = r.priceForInput.split(',');
  assert.equal(partes.length, 2);
  assert.equal(partes[1].length, 2);
});

test('simulador — priceForInput de preço inteiro inclui centavos "00"', () => {
  // 5,00 × 1,40 = 7,00 — deve gerar "7,00", não "7" ou "7,0"
  const r = calcSimulatorPrice(5, 40, 'markup');
  assert.ok(r !== null);
  assert.equal(r.priceForInput, '7,00');
});

// ---------------------------------------------------------------------------
// suggestBetterTier / applyTierSuggestion — congelamento de preço (Sprint 1)
// ---------------------------------------------------------------------------
// Cenário: refri (sellPrice 8, wholesalePrice 6,5 a partir de 6 un).

test('item entra varejo: sem sugestão enquanto não atinge o mínimo de atacado', () => {
  const cart = [makeItem({ productId: refri.id, price: 8.0, quantity: 3, name: 'Refri' })];
  const suggestion = suggestBetterTier(cart, refri);
  assert.equal(suggestion, null);
});

test('quantidade aumenta até o mínimo de atacado: sistema sugere, mas não altera o preço sozinho', () => {
  // Mesma linha, quantidade já em 6 (simula updateQuantity sem reprecificação automática)
  const cart = [makeItem({ productId: refri.id, price: 8.0, quantity: 6, name: 'Refri' })];

  const suggestion = suggestBetterTier(cart, refri);
  assert.ok(suggestion, 'deve sugerir atacado ao atingir o mínimo');
  assert.equal(suggestion!.suggestedMode, 'wholesale');
  assert.equal(suggestion!.suggestedLabel, 'Atacado');
  assert.equal(suggestion!.currentLabel, 'Varejo');
  assert.equal(suggestion!.suggestedPrice, 6.5);
  assert.equal(suggestion!.savings, 9.0); // (8 - 6.5) * 6

  // Preço da linha continua intacto — suggestBetterTier só leu, não alterou
  assert.equal(cart[0].price, 8.0);
  assert.equal(cart[0].isWholesale, false);
});

test('operador não aceita a sugestão: preço permanece o mesmo', () => {
  const cart = [makeItem({ productId: refri.id, price: 8.0, quantity: 6, name: 'Refri' })];
  const suggestion = suggestBetterTier(cart, refri);
  assert.ok(suggestion);

  // "Manter preço atual" = simplesmente não chamar applyTierSuggestion
  assert.equal(cart[0].price, 8.0);
  assert.equal(cart[0].isWholesale, false);
});

test('operador aceita a sugestão: preço muda somente após a confirmação explícita, e só na linha do produto sugerido', () => {
  const outroItem = makeItem({ productId: 'outro-produto', price: 3.0, quantity: 2, name: 'Outro' });
  const cart = [
    makeItem({ productId: refri.id, price: 8.0, quantity: 6, name: 'Refri' }),
    outroItem,
  ];
  const suggestion = suggestBetterTier(cart, refri);
  assert.ok(suggestion);

  // Antes de aplicar, nada mudou (mesma referência de array intacta)
  assert.equal(cart[0].price, 8.0);

  const newCart = applyTierSuggestion(cart, suggestion!);

  // Só depois da confirmação explícita o preço muda
  assert.equal(newCart[0].price, 6.5);
  assert.equal(newCart[0].isWholesale, true);

  // Linha de outro produto não é tocada
  assert.deepEqual(newCart[1], outroItem);

  // Array original passado pra suggestBetterTier/applyTierSuggestion não é mutado
  assert.equal(cart[0].price, 8.0);
  assert.equal(cart[0].isWholesale, false);
});

test('applyTierSuggestion não reprecifica uma linha já no preço sugerido ou melhor', () => {
  const jaAtacado = makeItem({ productId: refri.id, price: 6.5, quantity: 1, name: 'Refri (já atacado)', isWholesale: true });
  const varejo = makeItem({ productId: refri.id, price: 8.0, quantity: 6, name: 'Refri' });
  const cart = [jaAtacado, varejo];

  const suggestion = suggestBetterTier(cart, refri);
  assert.ok(suggestion);

  const newCart = applyTierSuggestion(cart, suggestion!);
  // A linha que já estava no preço de atacado não muda (nem precisa)
  assert.deepEqual(newCart[0], jaAtacado);
  // Só a linha mais cara é corrigida
  assert.equal(newCart[1].price, 6.5);
});

// ---------------------------------------------------------------------------
// Correção 3 (Sprint 1 da auditoria do PDV) — controle de desconto e preço
// manual. Espelham server/services/priceAuth.js; usadas no PDV só pra
// checagem de UX (abrir o modal de autorização antes de tentar o
// checkout) — a validação que vale de verdade é a do servidor.
// ---------------------------------------------------------------------------

test('officialPriceForMode retorna o preço oficial de cada camada', () => {
  assert.equal(officialPriceForMode(refri, 'unit'), 8.0);
  assert.equal(officialPriceForMode(refri, 'wholesale'), 6.5);
  assert.equal(officialPriceForMode(caixaCerveja, 'box'), caixaCerveja.boxPrice! / caixaCerveja.boxQuantity!);
});

test('preço manual: preço igual ao oficial não é desvio', () => {
  assert.equal(priceDeviatesFromOfficial(8.0, officialPriceForMode(refri, 'unit')), false);
});

test('preço manual: diferença pequena por arredondamento não é desvio', () => {
  assert.equal(priceDeviatesFromOfficial(8.004, officialPriceForMode(refri, 'unit')), false);
});

test('preço manual: preço menor ou maior que o oficial exige autorização', () => {
  assert.equal(priceDeviatesFromOfficial(6.0, officialPriceForMode(refri, 'unit')), true);
  assert.equal(priceDeviatesFromOfficial(10.0, officialPriceForMode(refri, 'unit')), true);
});

test('desconto: sem limite configurado, trava desligada por padrão', () => {
  assert.equal(discountExceedsThreshold(50, 100, null), false);
  assert.equal(discountExceedsThreshold(50, 100, {}), false);
});

test('desconto normal (abaixo do limite) não exige autorização', () => {
  const settings = { discountAuthThresholdType: 'percent' as const, discountAuthThresholdValue: 10 };
  assert.equal(discountExceedsThreshold(5, 200, settings), false);
});

test('desconto acima do limite (percentual ou fixo) exige autorização', () => {
  assert.equal(discountExceedsThreshold(30, 200, { discountAuthThresholdType: 'percent', discountAuthThresholdValue: 10 }), true);
  assert.equal(discountExceedsThreshold(25, 1000, { discountAuthThresholdType: 'fixed', discountAuthThresholdValue: 20 }), true);
});
