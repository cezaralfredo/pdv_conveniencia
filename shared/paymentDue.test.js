import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDueDate, addDays, formatDueDate, dueInfo } from './paymentDue.js';

test('normalizeDueDate aceita só AAAA-MM-DD de verdade', () => {
  assert.equal(normalizeDueDate('2026-12-05'), '2026-12-05');
  assert.equal(normalizeDueDate('2026-12-05T10:00:00.000Z'), '2026-12-05');
  assert.equal(normalizeDueDate('2026-02-31'), null);
  assert.equal(normalizeDueDate('05/12/2026'), null);
  assert.equal(normalizeDueDate(''), null);
  assert.equal(normalizeDueDate(null), null);
  assert.equal(normalizeDueDate(undefined), null);
  assert.equal(normalizeDueDate('1900-01-01'), null);
});

test('addDays atravessa mês e ano', () => {
  assert.equal(addDays('2026-11-28', 1), '2026-11-29');
  assert.equal(addDays('2026-11-28', 7), '2026-12-05');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});

test('formatDueDate', () => {
  assert.equal(formatDueDate('2026-12-05'), '05/12/2026');
  assert.equal(formatDueDate('2026-12-05', { short: true }), '05/12');
});

test('dueInfo relativo a hoje', () => {
  const today = '2026-11-28'; // sábado
  assert.deepEqual(dueInfo('2026-11-28', today), { day: '2026-11-28', status: 'today', days: 0, label: 'Paga hoje' });
  assert.equal(dueInfo('2026-11-29', today).label, 'Paga amanhã (dom)');
  assert.equal(dueInfo('2026-12-05', today).label, 'Paga em 05/12 (sáb)');
  assert.equal(dueInfo('2026-12-05', today).status, 'future');
  assert.equal(dueInfo('2026-11-27', today).label, 'Venceu 27/11 · 1 dia');
  assert.equal(dueInfo('2026-11-20', today).label, 'Venceu 20/11 · 8 dias');
  assert.equal(dueInfo('2026-11-20', today).status, 'late');
  assert.equal(dueInfo(null, today), null);
  assert.equal(dueInfo('lixo', today), null);
});
