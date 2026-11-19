// Validade da oferta (promoStart/promoEnd): agendamento ao salvar e o job que
// liga/desliga pelas datas. Postgres real (banco de teste).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import prisma from '../db/client.js';
import { applyPromoSchedule, expirePromotions, normalizePromoDate } from './promoExpiry.js';
import { storeDay } from '../../shared/dates.js';
import { createTestProduct, cleanupProduct } from '../routes/_testHarness.js';

after(async () => { await prisma.$disconnect().catch(() => {}); });

test('storeDay usa a hora da loja (Fortaleza, UTC-3)', () => {
  // 02:30 UTC do dia 6 ainda é dia 5 em Fortaleza
  assert.equal(storeDay(new Date('2026-10-06T02:30:00Z')), '2026-10-05');
  assert.equal(storeDay(new Date('2026-10-06T03:30:00Z')), '2026-10-06');
});

test('normalizePromoDate aceita só AAAA-MM-DD', () => {
  assert.equal(normalizePromoDate('2026-10-05'), '2026-10-05');
  assert.equal(normalizePromoDate('2026-10-05T10:00:00Z'), '2026-10-05');
  assert.equal(normalizePromoDate(''), null);
  assert.equal(normalizePromoDate('05/10/2026'), null);
  assert.equal(normalizePromoDate(null), null);
});

test('applyPromoSchedule: agenda início futuro, desliga vencida, limpa datas ao desligar à mão', () => {
  const today = '2026-10-05';
  assert.equal(applyPromoSchedule({ promoActive: true, promoStart: '2026-10-07', promoEnd: '2026-10-10' }, today).promoActive, false, 'agendada');
  assert.equal(applyPromoSchedule({ promoActive: true, promoStart: '2026-10-01', promoEnd: '2026-10-04' }, today).promoActive, false, 'vencida');
  assert.equal(applyPromoSchedule({ promoActive: true, promoStart: '2026-10-05', promoEnd: '2026-10-05' }, today).promoActive, true, 'último dia ainda vale');

  const manualOff = applyPromoSchedule({ promoActive: false, promoStart: '2026-10-01', promoEnd: '2026-10-10' }, today);
  assert.equal(manualOff.promoStart, null);
  assert.equal(manualOff.promoEnd, null);

  const scheduled = applyPromoSchedule({ promoActive: false, promoStart: '2026-10-07', promoEnd: '2026-10-10' }, today);
  assert.equal(scheduled.promoStart, '2026-10-07', 'agendada mantém as datas');

  const noDates = { promoActive: false };
  assert.equal(applyPromoSchedule(noDates, today), noDates, 'payload sem datas não mexe');
});

test('job liga a oferta no dia do início e desliga depois do fim', async () => {
  const scheduled = await createTestProduct({ promoPrice: 8, promoActive: false, promoStart: '2026-10-07', promoEnd: '2026-10-09' });
  const manualOff = await createTestProduct({ promoPrice: 8, promoActive: false }); // sem datas: nunca liga sozinha
  try {
    await expirePromotions({ prisma, now: new Date('2026-10-06T15:00:00Z') });
    assert.equal((await prisma.product.findUnique({ where: { id: scheduled.id } })).promoActive, false, 'antes do início');

    await expirePromotions({ prisma, now: new Date('2026-10-07T15:00:00Z') });
    assert.equal((await prisma.product.findUnique({ where: { id: scheduled.id } })).promoActive, true, 'no dia do início');

    await expirePromotions({ prisma, now: new Date('2026-10-09T23:00:00Z') }); // 20h do dia 9 na loja
    assert.equal((await prisma.product.findUnique({ where: { id: scheduled.id } })).promoActive, true, 'último dia');

    await expirePromotions({ prisma, now: new Date('2026-10-10T15:00:00Z') });
    assert.equal((await prisma.product.findUnique({ where: { id: scheduled.id } })).promoActive, false, 'depois do fim');

    await expirePromotions({ prisma, now: new Date('2026-10-11T15:00:00Z') });
    assert.equal((await prisma.product.findUnique({ where: { id: scheduled.id } })).promoActive, false, 'vencida não religa');
    assert.equal((await prisma.product.findUnique({ where: { id: manualOff.id } })).promoActive, false);
  } finally {
    await cleanupProduct(scheduled.id);
    await cleanupProduct(manualOff.id);
  }
});
