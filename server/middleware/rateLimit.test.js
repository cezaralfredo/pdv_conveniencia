import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkUserLogin, registerUserLoginFailure, clearUserLoginAttempts } from './rateLimit.js';

test('5 erros do mesmo IP travam só aquele IP', () => {
  for (let i = 0; i < 5; i++) registerUserLoginFailure('dono-a', '1.1.1.1');
  assert.equal(checkUserLogin('dono-a', '1.1.1.1').allowed, false);
  // o dono, de outro lugar, continua entrando
  assert.equal(checkUserLogin('dono-a', '2.2.2.2').allowed, true);
});

test('4 erros não travam', () => {
  for (let i = 0; i < 4; i++) registerUserLoginFailure('dono-b', '1.1.1.1');
  assert.equal(checkUserLogin('dono-b', '1.1.1.1').allowed, true);
});

test('ataque espalhado em vários IPs trava o usuário inteiro', () => {
  for (let ip = 0; ip < 30; ip++) registerUserLoginFailure('dono-c', `10.0.0.${ip}`);
  assert.equal(checkUserLogin('dono-c', '9.9.9.9').allowed, false);
});

test('login certo limpa as contagens', () => {
  for (let i = 0; i < 4; i++) registerUserLoginFailure('dono-d', '1.1.1.1');
  clearUserLoginAttempts('dono-d', '1.1.1.1');
  registerUserLoginFailure('dono-d', '1.1.1.1');
  assert.equal(checkUserLogin('dono-d', '1.1.1.1').allowed, true);
});

test('usuário diferente não é afetado', () => {
  for (let i = 0; i < 5; i++) registerUserLoginFailure('dono-e', '1.1.1.1');
  assert.equal(checkUserLogin('outro-e', '1.1.1.1').allowed, true);
});
