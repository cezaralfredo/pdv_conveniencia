import test from 'node:test';
import assert from 'node:assert/strict';
import { computeCardFee, extractCardFeeFromGross, getSaleCardFeeInfo, DEFAULT_TON_CARD_FEES_CONFIG, CompanySettings } from '../store/data.js';

const mockSettings: CompanySettings = {
  name: 'Geladão Sul',
  cnpj: '',
  phone: '',
  address: '',
  creditoFeeType: 'percent',
  creditoFeeValue: 3.09,
  debitoFeeType: 'percent',
  debitoFeeValue: 0.89,
  parceladoFeeType: 'percent',
  parceladoFeeValue: 4.5,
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

test('Ton 6.000 a 10.000 (Recebe na hora) — Visa/Master e Elo/Amex (Débito, Crédito 1x e Parcelado 2x a 21x)', () => {
  const tonSettings: CompanySettings = {
    ...mockSettings,
    debitoFeeValue: 1.34,
    creditoFeeValue: 3.31,
    parceladoFeeValue: 7.18,
    passCardFeeToCustomer: false,
    cardFeesConfig: JSON.stringify(DEFAULT_TON_CARD_FEES_CONFIG),
  };

  // Visa / Master
  assert.equal(computeCardFee(100, 'Débito', tonSettings, { brand: 'visa_master' }), 1.34);
  assert.equal(computeCardFee(100, 'Crédito', tonSettings, { brand: 'visa_master' }), 3.31);
  assert.equal(computeCardFee(100, 'Crédito Parcelado', tonSettings, { brand: 'visa_master', installments: 2 }), 7.18);
  assert.equal(computeCardFee(100, 'Crédito Parcelado', tonSettings, { brand: 'visa_master', installments: 12 }), 12.66);
  assert.equal(computeCardFee(100, 'Crédito Parcelado', tonSettings, { brand: 'visa_master', installments: 21 }), 20.48);

  // Elo / Amex
  assert.equal(computeCardFee(100, 'Débito', tonSettings, { brand: 'elo_amex' }), 2.63);
  assert.equal(computeCardFee(100, 'Crédito', tonSettings, { brand: 'elo_amex' }), 4.60);
  assert.equal(computeCardFee(100, 'Crédito Parcelado', tonSettings, { brand: 'elo_amex', installments: 2 }), 8.62);
  assert.equal(computeCardFee(100, 'Crédito Parcelado', tonSettings, { brand: 'elo_amex', installments: 12 }), 14.95);
  assert.equal(computeCardFee(100, 'Crédito Parcelado', tonSettings, { brand: 'elo_amex', installments: 21 }), 22.77);

  // Venda sem repassar taxa ao cliente: calcula internamente o valor líquido a receber da máquina
  const saleInfo = getSaleCardFeeInfo(
    { total: 100, paymentMethod: 'Crédito', cardFee: 0, cardBrand: 'visa_master', cardInstallments: 1 },
    tonSettings
  );
  assert.equal(saleInfo.hasCard, true);
  assert.equal(saleInfo.passedToCustomer, false);
  assert.equal(saleInfo.machineFee, 3.31);
  assert.equal(saleInfo.netFromMachine, 96.69);
});
