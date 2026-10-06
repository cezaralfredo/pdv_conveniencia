// Validade da oferta em lote (tela de Etiquetas): POST /api/products/promotions/dates
// grava só as datas dos produtos EM OFERTA da lista; o resto não muda.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { api, startTestServer, stopTestServer, createTestProduct, cleanupProduct } from './_testHarness.js';
import prisma from '../db/client.js';
import { storeToday } from '../services/promoExpiry.js';

before(async () => { await startTestServer(); });
after(async () => { await stopTestServer(); });

const addDays = (iso, n) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

test('validade em lote: só as ofertas mudam; início futuro agenda; datas invertidas recusam', async () => {
  const today = storeToday();
  const onPromo = await createTestProduct({ promoPrice: 8, promoActive: true });
  const noPromo = await createTestProduct({ promoPrice: 0, promoActive: false });
  const scheduledLater = await createTestProduct({ promoPrice: 7, promoActive: true });
  try {
    const end = addDays(today, 6);
    const res = await api('POST', '/api/products/promotions/dates', { ids: [onPromo.id, noPromo.id], promoStart: today, promoEnd: end });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.deepEqual(res.json.products.map(p => p.id), [onPromo.id]);

    const a = await prisma.product.findUnique({ where: { id: onPromo.id } });
    assert.equal(a.promoStart, today);
    assert.equal(a.promoEnd, end);
    assert.equal(a.promoActive, true);
    const b = await prisma.product.findUnique({ where: { id: noPromo.id } });
    assert.equal(b.promoStart, null, 'produto sem oferta não muda');

    const start = addDays(today, 2);
    await api('POST', '/api/products/promotions/dates', { ids: [scheduledLater.id], promoStart: start, promoEnd: addDays(today, 5) });
    const c = await prisma.product.findUnique({ where: { id: scheduledLater.id } });
    assert.equal(c.promoActive, false, 'início no futuro = agendada');
    assert.equal(c.promoStart, start);

    const bad = await api('POST', '/api/products/promotions/dates', { ids: [onPromo.id], promoStart: end, promoEnd: today });
    assert.equal(bad.status, 400);
  } finally {
    await cleanupProduct(onPromo.id);
    await cleanupProduct(noPromo.id);
    await cleanupProduct(scheduledLater.id);
  }
});
