// Testes de integração — Funcionários e Vales (Postgres real, banco de teste).
// Garante: vale + saída de caixa na mesma transação, idempotência por id,
// anulação com estorno (nunca delete), fechamento de período com Conta a
// Pagar do líquido, e bloqueio para quem não é admin/gerente.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import prisma from '../db/client.js';
import { createSession } from '../middleware/session.js';
import { api, startTestServer, stopTestServer, testId } from './_testHarness.js';

const created = { employees: [], registers: [], advances: [], settlements: [], users: [], roles: [] };

before(async () => { await startTestServer(); });
after(async () => {
  const advances = await prisma.employeeAdvance.findMany({ where: { employeeId: { in: created.employees } } });
  const cashFlowIds = advances.flatMap(a => [a.cashFlowId, `cf_vale_void_${a.id}`, `cf_vale_pago_${a.id}`]).filter(Boolean);
  await prisma.cashFlowVoid.deleteMany({ where: { originalEntryId: { in: cashFlowIds } } }).catch(() => {});
  await prisma.cashFlow.deleteMany({ where: { id: { in: cashFlowIds } } }).catch(() => {});
  const settlements = await prisma.employeeSettlement.findMany({ where: { employeeId: { in: created.employees } } });
  await prisma.payable.deleteMany({ where: { id: { in: settlements.map(s => s.payableId).filter(Boolean) } } }).catch(() => {});
  await prisma.employeeAdvance.deleteMany({ where: { employeeId: { in: created.employees } } }).catch(() => {});
  await prisma.employeeSettlement.deleteMany({ where: { employeeId: { in: created.employees } } }).catch(() => {});
  await prisma.employee.deleteMany({ where: { id: { in: created.employees } } }).catch(() => {});
  await prisma.cashRegister.deleteMany({ where: { id: { in: created.registers } } }).catch(() => {});
  await prisma.user.deleteMany({ where: { id: { in: created.users } } }).catch(() => {});
  await prisma.role.deleteMany({ where: { id: { in: created.roles } } }).catch(() => {});
  await stopTestServer();
});

async function newEmployee(overrides = {}) {
  const res = await api('POST', '/api/employees', { name: `Func Teste ${testId('e')}`, baseSalary: 1500, ...overrides });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  created.employees.push(res.json.employee.id);
  return res.json.employee;
}

async function newRegister(status = 'open') {
  const reg = await prisma.cashRegister.create({
    data: { id: testId('reg'), openingBalance: 100, status, operatorId: testId('op'), operatorName: 'Operador Teste' },
  });
  created.registers.push(reg.id);
  return reg;
}

async function giveAdvance(employeeId, amount, extra = {}) {
  const id = testId('vale');
  const res = await api('POST', '/api/employee-advances', { id, employeeId, amount, paymentMethod: 'Dinheiro', ...extra });
  return { id, res };
}

// ── Finalizar vale um a um ──────────────────────────────────────────────────

const finalize = (id, body) => api('POST', `/api/employee-advances/${id}/finalize`, body);

test('finalizar como "descontado do salário": vale sai do aberto, não mexe no caixa e o fechamento não o conta de novo', async () => {
  const emp = await newEmployee();
  const { id } = await giveAdvance(emp.id, 25);
  const { id: other } = await giveAdvance(emp.id, 10);
  const cashBefore = await prisma.cashFlow.count({ where: { description: { contains: emp.name } } });

  const res = await finalize(id, { mode: 'deducted' });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  const adv = await prisma.employeeAdvance.findUnique({ where: { id } });
  assert.equal(adv.status, 'settled');
  assert.equal(adv.finalizeMode, 'deducted');
  assert.ok(adv.finalizedAt);
  assert.equal(await prisma.cashFlow.count({ where: { description: { contains: emp.name } } }), cashBefore, 'nenhum lançamento novo');

  // Não pode ser anulado depois de finalizado
  const voidRes = await api('POST', `/api/employee-advances/${id}/void`, { reason: 'teste' });
  assert.equal(voidRes.status, 400);

  // O fechamento do período só desconta o que ainda está em aberto
  const settle = await api('POST', `/api/employees/${emp.id}/settle`, { id: testId('settle'), grossSalary: 100, createPayable: false });
  assert.equal(settle.status, 200, JSON.stringify(settle.json));
  assert.equal(settle.json.settlement.advanceCount, 1);
  assert.equal(settle.json.settlement.totalAdvances, 10);
  assert.equal((await prisma.employeeAdvance.findUnique({ where: { id: other } })).status, 'settled');
});

test('finalizar como "funcionário pagou" lança a entrada no caixa escolhido; repetir não duplica', async () => {
  const emp = await newEmployee();
  const reg = await newRegister();
  const { id } = await giveAdvance(emp.id, 40, { registerId: reg.id });

  const body = { mode: 'repaid', paymentMethod: 'Pix', registerId: reg.id };
  const r1 = await finalize(id, body);
  assert.equal(r1.status, 200, JSON.stringify(r1.json));
  const r2 = await finalize(id, body);
  assert.equal(r2.status, 200);
  assert.equal(r2.json.alreadyFinalized, true);

  const adv = await prisma.employeeAdvance.findUnique({ where: { id } });
  assert.equal(adv.status, 'repaid');
  assert.equal(adv.repaidMethod, 'Pix');
  const entries = await prisma.cashFlow.findMany({ where: { id: `cf_vale_pago_${id}` } });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].type, 'in');
  assert.equal(entries[0].amount, 40);
  assert.equal(entries[0].registerId, reg.id);
  assert.equal(entries[0].cashType, 'pix');
  assert.match(entries[0].description, /Devolução de vale/);
});

test('"funcionário pagou" exige a forma de pagamento e caixa fechado é recusado sem mudar o vale', async () => {
  const emp = await newEmployee();
  const closed = await newRegister('closed');
  const { id } = await giveAdvance(emp.id, 15);

  const semForma = await finalize(id, { mode: 'repaid' });
  assert.equal(semForma.status, 400);
  const caixaFechado = await finalize(id, { mode: 'repaid', paymentMethod: 'Dinheiro', registerId: closed.id });
  assert.equal(caixaFechado.status, 400);

  const adv = await prisma.employeeAdvance.findUnique({ where: { id } });
  assert.equal(adv.status, 'open', 'continua em aberto');
  assert.equal(await prisma.cashFlow.count({ where: { id: `cf_vale_pago_${id}` } }), 0);
});

test('vale anulado não pode ser finalizado', async () => {
  const emp = await newEmployee();
  const { id } = await giveAdvance(emp.id, 12);
  const v = await api('POST', `/api/employee-advances/${id}/void`, { reason: 'lançado errado' });
  assert.equal(v.status, 200, JSON.stringify(v.json));
  const res = await finalize(id, { mode: 'deducted' });
  assert.equal(res.status, 400);
  assert.equal((await prisma.employeeAdvance.findUnique({ where: { id } })).status, 'voided');
});

test('vale dentro do caixa cria o vale E a saída no caixa na mesma operação', async () => {
  const emp = await newEmployee();
  const reg = await newRegister();
  const { id, res } = await giveAdvance(emp.id, 50, { registerId: reg.id, notes: 'adiantamento' });
  assert.equal(res.status, 200, JSON.stringify(res.json));

  const advance = await prisma.employeeAdvance.findUnique({ where: { id } });
  assert.equal(advance.status, 'open');
  assert.equal(advance.amount, 50);
  const cf = await prisma.cashFlow.findUnique({ where: { id: advance.cashFlowId } });
  assert.equal(cf.type, 'out');
  assert.equal(cf.amount, 50);
  assert.equal(cf.registerId, reg.id);
  assert.equal(cf.cashType, 'cash');
  assert.match(cf.description, /Vale funcionário/);
});

test('vale fora do caixa gera saída sem caixa (não mexe na gaveta de ninguém)', async () => {
  const emp = await newEmployee();
  const { id, res } = await giveAdvance(emp.id, 30, { paymentMethod: 'Pix' });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  const advance = await prisma.employeeAdvance.findUnique({ where: { id } });
  const cf = await prisma.cashFlow.findUnique({ where: { id: advance.cashFlowId } });
  assert.equal(cf.registerId, null);
  assert.equal(cf.cashType, 'pix');
});

test('reenviar o mesmo vale (duplo clique/retry) não duplica vale nem saída de caixa', async () => {
  const emp = await newEmployee();
  const id = testId('vale');
  const body = { id, employeeId: emp.id, amount: 40, paymentMethod: 'Dinheiro' };
  const r1 = await api('POST', '/api/employee-advances', body);
  const r2 = await api('POST', '/api/employee-advances', body);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal(r2.json.alreadyProcessed, true);
  assert.equal(await prisma.employeeAdvance.count({ where: { employeeId: emp.id } }), 1);
  assert.equal(await prisma.cashFlow.count({ where: { id: `cf_vale_${id}` } }), 1);
});

test('CONCORRÊNCIA — duas requisições simultâneas do mesmo vale geram um único vale e uma única saída', async () => {
  const emp = await newEmployee();
  const id = testId('vale');
  const body = { id, employeeId: emp.id, amount: 25, paymentMethod: 'Dinheiro' };
  const [r1, r2] = await Promise.all([api('POST', '/api/employee-advances', body), api('POST', '/api/employee-advances', body)]);
  assert.equal(r1.status, 200, JSON.stringify(r1.json));
  assert.equal(r2.status, 200, JSON.stringify(r2.json));
  assert.equal(await prisma.employeeAdvance.count({ where: { employeeId: emp.id } }), 1);
  assert.equal(await prisma.cashFlow.count({ where: { id: `cf_vale_${id}` } }), 1);
});

test('caixa fechado é rejeitado e nada é gravado (rollback)', async () => {
  const emp = await newEmployee();
  const reg = await newRegister('closed');
  const { id, res } = await giveAdvance(emp.id, 20, { registerId: reg.id });
  assert.equal(res.status, 400);
  assert.match(res.json.error, /não está aberto/);
  assert.equal(await prisma.employeeAdvance.findUnique({ where: { id } }), null);
  assert.equal(await prisma.cashFlow.findUnique({ where: { id: `cf_vale_${id}` } }), null);
});

test('funcionário desativado não pode receber vale', async () => {
  const emp = await newEmployee({ active: false });
  const { res } = await giveAdvance(emp.id, 10);
  assert.equal(res.status, 400);
  assert.match(res.json.error, /desativado/);
});

test('valor zero ou negativo é rejeitado', async () => {
  const emp = await newEmployee();
  const { res } = await giveAdvance(emp.id, 0);
  assert.equal(res.status, 400);
});

test('anular vale marca como anulado e estorna a saída (sem apagar nada); anular de novo não duplica o estorno', async () => {
  const emp = await newEmployee();
  const reg = await newRegister();
  const { id } = await giveAdvance(emp.id, 60, { registerId: reg.id });

  const v1 = await api('POST', `/api/employee-advances/${id}/void`, { reason: 'lançado errado' });
  assert.equal(v1.status, 200, JSON.stringify(v1.json));
  const advance = await prisma.employeeAdvance.findUnique({ where: { id } });
  assert.equal(advance.status, 'voided');
  assert.equal(advance.voidedReason, 'lançado errado');

  const original = await prisma.cashFlow.findUnique({ where: { id: advance.cashFlowId } });
  assert.equal(original.voided, true, 'lançamento original continua existindo, só marcado como anulado');
  const reversal = await prisma.cashFlow.findUnique({ where: { id: `cf_vale_void_${id}` } });
  assert.equal(reversal.type, 'in');
  assert.equal(reversal.amount, 60);
  assert.equal(reversal.registerId, reg.id);
  assert.equal(reversal.reversalOf, original.id);

  const v2 = await api('POST', `/api/employee-advances/${id}/void`, { reason: 'de novo' });
  assert.equal(v2.status, 200);
  assert.equal(v2.json.alreadyVoided, true);
  assert.equal(await prisma.cashFlow.count({ where: { reversalOf: original.id } }), 1);
});

test('anular exige motivo', async () => {
  const emp = await newEmployee();
  const { id } = await giveAdvance(emp.id, 15);
  const res = await api('POST', `/api/employee-advances/${id}/void`, { reason: '  ' });
  assert.equal(res.status, 400);
  assert.equal((await prisma.employeeAdvance.findUnique({ where: { id } })).status, 'open');
});

test('fechamento desconta os vales em aberto e gera Conta a Pagar do líquido (bruto − vales)', async () => {
  const emp = await newEmployee();
  const a1 = await giveAdvance(emp.id, 100);
  const a2 = await giveAdvance(emp.id, 50.5);
  const voided = await giveAdvance(emp.id, 999);
  await api('POST', `/api/employee-advances/${voided.id}/void`, { reason: 'errado' });

  const settlementId = testId('settle');
  const res = await api('POST', `/api/employees/${emp.id}/settle`, {
    id: settlementId, grossSalary: 1500, createPayable: true, dueDate: new Date().toISOString(),
  });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.settlement.advanceCount, 2, 'vale anulado não entra no fechamento');
  assert.equal(res.json.settlement.totalAdvances, 150.5);
  assert.equal(res.json.settlement.netAmount, 1349.5);

  const payable = await prisma.payable.findUnique({ where: { id: res.json.settlement.payableId } });
  assert.equal(payable.amount, 1349.5);
  assert.equal(payable.category, 'salario');
  assert.equal(payable.status, 'pending');

  for (const { id } of [a1, a2]) {
    const adv = await prisma.employeeAdvance.findUnique({ where: { id } });
    assert.equal(adv.status, 'settled');
    assert.equal(adv.settlementId, settlementId);
  }
  assert.equal((await prisma.employeeAdvance.findUnique({ where: { id: voided.id } })).status, 'voided');

  // Vale já descontado não pode mais ser anulado (o dinheiro já foi abatido do salário)
  const voidSettled = await api('POST', `/api/employee-advances/${a1.id}/void`, { reason: 'tentativa' });
  assert.equal(voidSettled.status, 400);
  assert.match(voidSettled.json.error, /descontado/);
});

test('fechamento reenviado com o mesmo id não gera segunda Conta a Pagar', async () => {
  const emp = await newEmployee();
  await giveAdvance(emp.id, 200);
  const body = { id: testId('settle'), grossSalary: 1000, createPayable: true };
  const [r1, r2] = await Promise.all([
    api('POST', `/api/employees/${emp.id}/settle`, body),
    api('POST', `/api/employees/${emp.id}/settle`, body),
  ]);
  assert.equal(r1.status, 200, JSON.stringify(r1.json));
  assert.equal(r2.status, 200, JSON.stringify(r2.json));
  assert.equal(await prisma.employeeSettlement.count({ where: { employeeId: emp.id } }), 1);
  assert.equal(await prisma.payable.count({ where: { id: `payable_settle_${body.id}` } }), 1);
});

test('vales maiores que o salário: fecha o período mas não gera Conta a Pagar negativa', async () => {
  const emp = await newEmployee();
  await giveAdvance(emp.id, 800);
  const res = await api('POST', `/api/employees/${emp.id}/settle`, { id: testId('settle'), grossSalary: 500, createPayable: true });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.payable, null);
  assert.equal(res.json.settlement.netAmount, -300);
  assert.equal(await prisma.employeeAdvance.count({ where: { employeeId: emp.id, status: 'open' } }), 0);
});

test('fechamento sem vales em aberto e sem gerar conta é rejeitado', async () => {
  const emp = await newEmployee();
  const res = await api('POST', `/api/employees/${emp.id}/settle`, { id: testId('settle') });
  assert.equal(res.status, 400);
  assert.equal(await prisma.employeeSettlement.count({ where: { employeeId: emp.id } }), 0);
});

test('usuário que não é admin/gerente não acessa nem registra vales (bloqueio no servidor)', async () => {
  const emp = await newEmployee();
  const role = await prisma.role.create({ data: { id: testId('role'), name: `Vendedor Teste ${testId('r')}`, permissions: ['pdv', 'pedidos'] } });
  created.roles.push(role.id);
  const user = await prisma.user.create({ data: { id: testId('user'), name: 'Vendedor Teste', username: testId('vend'), password: 'x', roleId: role.id } });
  created.users.push(user.id);
  const sessionId = await createSession(user.id, user.username, '127.0.0.1');

  const list = await api('GET', '/api/employees', undefined, { sessionId });
  assert.equal(list.status, 403);
  const { id } = { id: testId('vale') };
  const create = await api('POST', '/api/employee-advances', { id, employeeId: emp.id, amount: 10, paymentMethod: 'Dinheiro' }, { sessionId });
  assert.equal(create.status, 403);
  assert.equal(await prisma.employeeAdvance.findUnique({ where: { id } }), null);
});
