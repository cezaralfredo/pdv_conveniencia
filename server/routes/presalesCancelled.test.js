// Aba "Cancelados" de Pedidos: GET /api/presales/cancelled traz só os
// cancelados do período, com quem cancelou (AuditLog PRESALE_CANCELLED).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { api, startTestServer, stopTestServer, testId } from './_testHarness.js';
import prisma from '../db/client.js';
import { createSession } from '../middleware/session.js';
import { hashPassword } from '../utils/crypto.js';

before(async () => { await startTestServer(); });
after(async () => { await stopTestServer(); });

test('vendedor (mesmo com permissão de pedidos) não vê os cancelados', async () => {
  const roleId = testId('role');
  await prisma.role.create({ data: { id: roleId, name: `Vendedor Pedidos ${roleId}`, permissions: ['pdv', 'pedidos'] } });
  const user = await prisma.user.create({ data: { id: testId('user'), name: 'Vendedor', username: testId('vend'), password: hashPassword('x'), roleId } });
  try {
    const sessionId = await createSession(user.id, user.username, '127.0.0.1');
    const res = await api('GET', '/api/presales/cancelled', undefined, { sessionId });
    assert.equal(res.status, 403);
  } finally {
    await prisma.session.deleteMany({ where: { userId: user.id } }).catch(() => {});
    await prisma.user.delete({ where: { id: user.id } });
    await prisma.role.delete({ where: { id: roleId } });
  }
});

test('lista pedidos cancelados com quem cancelou; ativos e antigos ficam fora', async () => {
  const cancelled = testId('pre');
  const active = testId('pre');
  const old = testId('pre');
  const longAgo = new Date(Date.now() - 40 * 864e5);
  await prisma.presale.create({ data: { id: cancelled, status: 'cancelled', total: 25, customerName: 'Cliente Cancelado', source: 'catalog', items: { create: [{ productName: 'Item X', quantity: 2, unitPrice: 12.5, total: 25 }] } } });
  await prisma.presale.create({ data: { id: active, status: 'pending', total: 10 } });
  await prisma.presale.create({ data: { id: old, status: 'cancelled', total: 5 } });
  await prisma.$executeRawUnsafe(`UPDATE "Presale" SET "updatedAt" = $1 WHERE id = $2`, longAgo, old);
  const log = await prisma.auditLog.create({ data: { action: 'PRESALE_CANCELLED', entityType: 'presale', entityId: cancelled, username: 'miguel' } });
  try {
    const res = await api('GET', '/api/presales/cancelled?days=30');
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const ids = res.json.map(r => r.id);
    assert.ok(ids.includes(cancelled));
    assert.ok(!ids.includes(active), 'pedido ativo não entra');
    assert.ok(!ids.includes(old), 'cancelado fora do período não entra');
    const row = res.json.find(r => r.id === cancelled);
    assert.equal(row.cancelledBy, 'miguel');
    assert.equal(row.items[0].name, 'Item X');
    assert.ok(row.cancelledAt);
  } finally {
    await prisma.auditLog.delete({ where: { id: log.id } }).catch(() => {});
    await prisma.presaleItem.deleteMany({ where: { presaleId: { in: [cancelled, active, old] } } });
    await prisma.presale.deleteMany({ where: { id: { in: [cancelled, active, old] } } });
  }
});
