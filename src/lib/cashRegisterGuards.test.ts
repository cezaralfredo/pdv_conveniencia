import test from 'node:test';
import assert from 'node:assert/strict';
import { isOpenRegisterConflict } from './cashRegisterGuards';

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
