import test from 'node:test';
import assert from 'node:assert/strict';
import { detectBeerType, isBeerProduct, getBeerTypeBadge, BEER_TYPE_OPTIONS } from './beer.js';

test('detectBeerType — respeita beerType explícito do produto', () => {
  const p1 = { name: 'Cerveja Qualquer', beerType: 'puro_malte' as const };
  assert.equal(detectBeerType(p1), 'puro_malte');

  const p2 = { name: 'Bebida Teste', beerType: 'ultra' as const };
  assert.equal(detectBeerType(p2), 'ultra');

  const p3 = { name: 'Cerveja Especial', beerType: 'sem_gluten' as const };
  assert.equal(detectBeerType(p3), 'sem_gluten');

  const p4 = { name: 'Cerveja Comum', beerType: 'comum' as const };
  assert.equal(detectBeerType(p4), 'comum');
});

test('detectBeerType — detecta Sem Glúten por palavras-chave', () => {
  assert.equal(detectBeerType({ name: 'Cerveja Stella Artois Sem Glúten 330ml' }), 'sem_gluten');
  assert.equal(detectBeerType({ name: 'Cerveja Gluten Free Artesanal 500ml' }), 'sem_gluten');
  assert.equal(detectBeerType({ name: 'Cerveja Germânia', description: 'Zero glúten para celíacos' }), 'sem_gluten');
});

test('detectBeerType — detecta Ultra / Low Carb por palavras-chave', () => {
  assert.equal(detectBeerType({ name: 'Cerveja Michelob Ultra 330ml' }), 'ultra');
  assert.equal(detectBeerType({ name: 'Cerveja Amstel Ultra Lata 269ml' }), 'ultra');
  assert.equal(detectBeerType({ name: 'Cerveja Low Carb Premium' }), 'ultra');
});

test('detectBeerType — detecta Puro Malte por marcas e palavras-chave', () => {
  assert.equal(detectBeerType({ name: 'Cerveja Heineken Long Neck 330ml' }), 'puro_malte');
  assert.equal(detectBeerType({ name: 'Cerveja Spaten Lata 350ml' }), 'puro_malte');
  assert.equal(detectBeerType({ name: 'Cerveja Brahma Duplo Malte Lata 350ml' }), 'puro_malte');
  assert.equal(detectBeerType({ name: 'Cerveja Eisenbahn Pilsen 355ml' }), 'puro_malte');
  assert.equal(detectBeerType({ name: 'Cerveja Corona Extra 330ml' }), 'puro_malte');
  assert.equal(detectBeerType({ name: 'Cerveja Amstel Puro Malte 350ml' }), 'puro_malte');
  assert.equal(detectBeerType({ name: 'Cerveja Original 600ml' }), 'puro_malte');
});

test('detectBeerType — detecta Cervejas tradicionais/comuns', () => {
  assert.equal(detectBeerType({ name: 'Cerveja Skol Lata 350ml' }), 'comum');
  assert.equal(detectBeerType({ name: 'Cerveja Brahma Chopp Lata 350ml' }), 'comum');
  assert.equal(detectBeerType({ name: 'Cerveja Antarctica Boa 600ml' }), 'comum');
  assert.equal(detectBeerType({ name: 'Cerveja Itaipava 350ml' }), 'comum');
});

test('detectBeerType — não classifica produtos que não são cerveja', () => {
  assert.equal(detectBeerType({ name: 'Vodka Smirnoff 998ml', category: 'DESTILADOS' }), null);
  assert.equal(detectBeerType({ name: 'Refrigerante Coca-Cola 2L', category: 'REFRIGERANTES' }), null);
  assert.equal(detectBeerType({ name: 'Gelo em Cubo 5kg', category: 'GELO' }), null);
});

test('isBeerProduct — reconhece cervejas por categoria e nome', () => {
  assert.equal(isBeerProduct({ category: 'CERVEJA LATA', name: 'Qualquer' }), true);
  assert.equal(isBeerProduct({ category: 'OUTROS', name: 'Cerveja Artesanal' }), true);
  assert.equal(isBeerProduct({ category: 'DESTILADOS', name: 'Whisky Red Label' }), false);
});

test('getBeerTypeBadge — retorna selos corretos com emojis', () => {
  assert.equal(getBeerTypeBadge('puro_malte')?.emoji, '🌾');
  assert.equal(getBeerTypeBadge('ultra')?.emoji, '⚡');
  assert.equal(getBeerTypeBadge('sem_gluten')?.emoji, '🌿');
  assert.equal(getBeerTypeBadge('comum')?.emoji, '🍺');
  assert.equal(getBeerTypeBadge(null), null);
});

test('BEER_TYPE_OPTIONS — possui todas as opções', () => {
  const keys = BEER_TYPE_OPTIONS.map(o => o.key);
  assert.deepEqual(keys, ['all', 'puro_malte', 'ultra', 'sem_gluten', 'comum']);
});
