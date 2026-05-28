import test from 'node:test';
import assert from 'node:assert/strict';
import { validateOpenRegister, isOpenRegisterConflict } from './cashRegisterGuards';

// ────────────────────────────────────────────────────────────────
// validateOpenRegister
// ────────────────────────────────────────────────────────────────

test('abrir primeiro caixa → ok', () => {
  const result = validateOpenRegister(null, true, 'open', 'op-1');
  assert.equal(result.ok, true);
});

test('abrir segundo caixa com mesmo operador → erro 409', () => {
  const result = validateOpenRegister('reg-existente', true, 'open', 'op-1');
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.status, 409);
    assert.match(result.error, /caixa aberto/i);
  }
});

test('fechar caixa (status closed) → ok mesmo com operador repetido', () => {
  // status 'closed' nunca viola a constraint (índice só cobre 'open')
  const result = validateOpenRegister('reg-existente', true, 'closed', 'op-1');
  assert.equal(result.ok, true);
});

test('atualizar caixa existente (isNewRecord=false) → ok mesmo com conflito', () => {
  // PUT em caixa já existente não deve bloquear
  const result = validateOpenRegister('reg-existente', false, 'open', 'op-1');
  assert.equal(result.ok, true);
});

test('operatorId null (admin sem operador) → ok, sem restrição', () => {
  const result = validateOpenRegister('reg-existente', true, 'open', null);
  assert.equal(result.ok, true);
});

test('incomingStatus undefined → trata como open → bloqueia se conflito', () => {
  const result = validateOpenRegister('reg-existente', true, undefined, 'op-2');
  assert.equal(result.ok, false);
});

test('fechar caixa → abrir novo → ok (sem caixa aberto agora)', () => {
  // Simula o ciclo: abrir → fechar → abrir novo
  // Após fechar, existingOpenId seria null para o próximo registro
  const result = validateOpenRegister(null, true, 'open', 'op-1');
  assert.equal(result.ok, true);
});

// ────────────────────────────────────────────────────────────────
// isOpenRegisterConflict
// ────────────────────────────────────────────────────────────────

test('detecta erro Prisma P2002 com index correto', () => {
  const err = {
    code: 'P2002',
    message: 'Unique constraint failed on the fields: (`operatorId`)',
    meta: { target: 'CashRegister_operator_open_unique' },
  };
  assert.equal(isOpenRegisterConflict(err), true);
});

test('detecta erro PostgreSQL nativo 23505 com mensagem do índice', () => {
  const err = {
    code: '23505',
    message: 'duplicate key value violates unique constraint "cashregister_operator_open_unique"',
  };
  assert.equal(isOpenRegisterConflict(err), true);
});

test('não confunde com outro índice único (ex: Product.code)', () => {
  const err = {
    code: 'P2002',
    message: 'Unique constraint failed on the fields: (`code`)',
    meta: { target: 'Product_code_key' },
  };
  assert.equal(isOpenRegisterConflict(err), false);
});

test('não confunde violação de unique constraint em outro modelo', () => {
  const err = {
    code: '23505',
    message: 'duplicate key value violates unique constraint "User_username_key"',
  };
  assert.equal(isOpenRegisterConflict(err), false);
});

test('retorna false para erro genérico sem código', () => {
  const err = new Error('Algo deu errado');
  assert.equal(isOpenRegisterConflict(err), false);
});

test('retorna false para valor nulo', () => {
  assert.equal(isOpenRegisterConflict(null), false);
  assert.equal(isOpenRegisterConflict(undefined), false);
});
