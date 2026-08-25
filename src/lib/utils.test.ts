import test from 'node:test';
import assert from 'node:assert/strict';
import { isSimpleProduct, shouldConfirmQuickPay } from './utils';

// Sprint 2 (UX/UI do PDV) — Fase 1: critério de "produto simples" (clique
// direto no carrinho vs. abrir modal). Ver comentário em utils.ts.

test('produto só com preço de varejo é simples', () => {
  assert.equal(isSimpleProduct({ sellPrice: 8.0 }), true);
});

test('produto sem preço configurado não é simples', () => {
  assert.equal(isSimpleProduct({ sellPrice: 0 }), false);
  assert.equal(isSimpleProduct({}), false);
});

test('produto pesável nunca é simples', () => {
  assert.equal(isSimpleProduct({ sellPrice: 8.0, isWeighted: true }), false);
});

test('kit nunca é simples', () => {
  assert.equal(isSimpleProduct({ sellPrice: 8.0, isKit: true }), false);
});

test('produto com preço de atacado configurado não é simples', () => {
  assert.equal(isSimpleProduct({ sellPrice: 8.0, wholesalePrice: 6.5 }), false);
});

test('produto com preço de atacarejo configurado não é simples', () => {
  assert.equal(isSimpleProduct({ sellPrice: 8.0, atacarejoPrice: 5.9 }), false);
});

test('produto com caixa/fardo (qty > 1) configurado não é simples', () => {
  assert.equal(isSimpleProduct({ sellPrice: 8.0, boxPrice: 96, boxQuantity: 12 }), false);
});

test('boxPrice configurado mas boxQuantity <= 1 não conta como camada extra', () => {
  // boxQuantity 1 (ou ausente) significa "caixa" não é uma unidade de venda real
  assert.equal(isSimpleProduct({ sellPrice: 8.0, boxPrice: 8.0, boxQuantity: 1 }), true);
});

test('produto com repreço configurado não é simples', () => {
  assert.equal(isSimpleProduct({ sellPrice: 8.0, repricePrice: 7.0 }), false);
});

test('produto com preço de kit configurado não é simples', () => {
  assert.equal(isSimpleProduct({ sellPrice: 8.0, kitPrice: 20.0 }), false);
});

test('promoção ativa não desqualifica um produto simples (não é uma camada de escolha)', () => {
  // isSimpleProduct não recebe promoActive/promoPrice — não são considerados
  // camada; o preço de exibição (com ou sem promo) é resolvido por getDefaultPrice.
  assert.equal(isSimpleProduct({ sellPrice: 8.0 }), true);
});

// ---------------------------------------------------------------------------
// shouldConfirmQuickPay — Sprint 2, Fase 2 (atalho de pagamento rápido)
// ---------------------------------------------------------------------------

test('clique de confirmação rápido demais (duplo-clique acidental) é ignorado', () => {
  assert.equal(shouldConfirmQuickPay(1000, 1200), false); // 200ms depois
  assert.equal(shouldConfirmQuickPay(1000, 1399), false); // 399ms depois
});

test('clique de confirmação após o intervalo mínimo é aceito', () => {
  assert.equal(shouldConfirmQuickPay(1000, 1400), true); // exatamente 400ms
  assert.equal(shouldConfirmQuickPay(1000, 2000), true);
});

test('intervalo mínimo customizado é respeitado', () => {
  assert.equal(shouldConfirmQuickPay(1000, 1250, 200), true);
  assert.equal(shouldConfirmQuickPay(1000, 1050, 200), false);
});
