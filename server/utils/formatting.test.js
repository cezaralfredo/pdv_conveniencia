import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatTitleCase } from './formatting.js';

test('formatTitleCase converte nomes para Title Case inteligente', () => {
  assert.equal(
    formatTitleCase('CERVEJA BRAHMA CHOPP LATA 350ML'),
    'Cerveja Brahma Chopp Lata 350ml'
  );
  assert.equal(
    formatTitleCase('cerveja skol 350ml'),
    'Cerveja Skol 350ml'
  );
  assert.equal(
    formatTitleCase('COCA-COLA 2L'),
    'Coca-Cola 2L'
  );
  assert.equal(
    formatTitleCase('AGUA MINERAL SEM GAS 500ML'),
    'Agua Mineral sem Gas 500ml'
  );
  assert.equal(
    formatTitleCase('suco de laranja 1l'),
    'Suco de Laranja 1L'
  );
  assert.equal(
    formatTitleCase('VODKA SMIRNOFF ICE 275ML'),
    'Vodka Smirnoff ICE 275ml'
  );
  assert.equal(
    formatTitleCase('CERVEJA HEINEKEN LONG NECK 330ML'),
    'Cerveja Heineken Long Neck 330ml'
  );
  assert.equal(
    formatTitleCase('WHISKY JOHNNIE WALKER RED LABEL 1L'),
    'Whisky Johnnie Walker Red Label 1L'
  );
  assert.equal(
    formatTitleCase('cerveja colorado ipa 600ml'),
    'Cerveja Colorado IPA 600ml'
  );
  assert.equal(
    formatTitleCase('PACK CERVEJA BRAHMA DUPLO MALTE 12X350ML'),
    'Pack Cerveja Brahma Duplo Malte 12x350ml'
  );
  assert.equal(
    formatTitleCase('REFRIGERANTE GUARANA ANTARCTICA ZERO 2L'),
    'Refrigerante Guarana Antarctica Zero 2L'
  );
  assert.equal(
    formatTitleCase('cachaça 51 965ml'),
    'Cachaça 51 965ml'
  );
});

test('formatTitleCase trata casos extremos e valores vazios', () => {
  assert.equal(formatTitleCase(''), '');
  assert.equal(formatTitleCase(null), '');
  assert.equal(formatTitleCase(undefined), '');
  assert.equal(formatTitleCase('   '), '');
  assert.equal(formatTitleCase('   BRAHMA   CHOPP   '), 'Brahma Chopp');
});

test('sanitizePresaleItem: paymentDueDate só aceita AAAA-MM-DD válido', async () => {
  const { sanitizePresaleItem } = await import('./formatting.js');
  const num = (v) => Number(v) || 0;
  assert.equal(sanitizePresaleItem({ paymentDueDate: '2026-12-05' }, num).paymentDueDate, '2026-12-05');
  assert.equal(sanitizePresaleItem({ paymentDueDate: '31/12/2026' }, num).paymentDueDate, null);
  assert.equal(sanitizePresaleItem({ paymentDueDate: null }, num).paymentDueDate, null);
  // Não enviado: não mexe na coluna
  assert.equal('paymentDueDate' in sanitizePresaleItem({ total: 1 }, num), false);
});
