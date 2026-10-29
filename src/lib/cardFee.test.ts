import test from 'node:test';
import assert from 'node:assert/strict';
import { computeCardFee, extractCardFeeFromGross, CompanySettings } from '../store/data.js';

const mockSettings: CompanySettings = {
  id: 'company',
  name: 'Geladão Sul',
  creditoFeeType: 'percent',
  creditoFeeValue: 3.09,
  debitoFeeType: 'percent',
  debitoFeeValue: 0.89,
  parceladoFeeType: 'percent',
  parceladoFeeValue: 4.5,
  cashbackEnabled: false,
  cashbackPercent: 0,
  cashbackMinRedeem: 0,
  cashbackExpiryDays: 0,
};

test('cardFee — Caso do Pedido Everton Macedo (Base R$ 118,27 com 3,09% crédito)', () => {
  const baseTotal = 118.27;

  // 1. Cálculo da taxa a adicionar ao total da venda/pedido
  const fee = computeCardFee(baseTotal, 'Crédito', mockSettings);
  assert.equal(fee, 3.65);

  // 2. Total cobrado do cliente no pedido e no PDV
  const grossTotal = Math.round((baseTotal + fee) * 100) / 100;
  assert.equal(grossTotal, 121.92);

  // 3. Extração da taxa embutida no valor cobrado (para split ou conciliação)
  const extractedFee = extractCardFeeFromGross(grossTotal, 'Crédito', mockSettings);
  assert.equal(extractedFee, 3.65);

  // 4. Líquido que entra no caixa após descontar a taxa
  const netAmount = Math.round((grossTotal - extractedFee) * 100) / 100;
  assert.equal(netAmount, 118.27);
});

test('cardFee — Débito percentual (0.89%)', () => {
  const baseTotal = 100.00;
  const fee = computeCardFee(baseTotal, 'Débito', mockSettings);
  assert.equal(fee, 0.89);

  const gross = baseTotal + fee;
  assert.equal(gross, 100.89);

  const extracted = extractCardFeeFromGross(gross, 'Débito', mockSettings);
  assert.equal(extracted, 0.89);
});

test('cardFee — Taxa fixa (R$ 1,50)', () => {
  const fixedSettings: CompanySettings = {
    ...mockSettings,
    creditoFeeType: 'fixed',
    creditoFeeValue: 1.50,
  };

  const baseTotal = 50.00;
  const fee = computeCardFee(baseTotal, 'Crédito', fixedSettings);
  assert.equal(fee, 1.50);

  const gross = baseTotal + fee;
  assert.equal(gross, 51.50);

  const extracted = extractCardFeeFromGross(gross, 'Crédito', fixedSettings);
  assert.equal(extracted, 1.50);
});

test('cardFee — Formas sem taxa (Pix, Dinheiro)', () => {
  assert.equal(computeCardFee(100, 'Pix', mockSettings), 0);
  assert.equal(computeCardFee(100, 'Dinheiro', mockSettings), 0);
  assert.equal(extractCardFeeFromGross(100, 'Pix', mockSettings), 0);
  assert.equal(extractCardFeeFromGross(100, 'Dinheiro', mockSettings), 0);
});
