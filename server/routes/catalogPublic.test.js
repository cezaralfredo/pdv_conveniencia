// Testes de integração — catálogo público (Postgres real, banco de teste):
// payload só com campos públicos, kits com componentes e fotos otimizadas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import prisma from '../db/client.js';
import { startTestServer, stopTestServer, testId, createTestProduct, createKitProduct, cleanupProduct } from './_testHarness.js';
import { productImageVersion } from '../services/productImages.js';
import { deleteSyncCache } from '../middleware/cache.js';

const uploadsDir = path.resolve('uploads');
const createdFiles = [];

before(async () => { await startTestServer(); fs.mkdirSync(uploadsDir, { recursive: true }); });
after(async () => {
  for (const f of createdFiles) fs.rmSync(f, { force: true });
  await stopTestServer();
});

const get = async (p, opts = {}) => {
  const { baseUrl } = await startTestServer();
  // Produtos são criados direto no banco (sem a rota que limpa o cache do catálogo)
  if (p.startsWith('/api/public/catalog')) deleteSyncCache('public_catalog');
  return fetch(`${baseUrl}${p}`, { redirect: 'manual', ...opts });
};

const makePng = async (width, height) => {
  const { default: sharp } = await import('sharp');
  return sharp({ create: { width, height, channels: 3, background: { r: 245, g: 158, b: 11 } } }).png().toBuffer();
};

test('catálogo público não expõe preço de custo nem campos internos', async () => {
  const product = await createTestProduct({ name: 'Cerveja Pública', buyPrice: 2.5, sellPrice: 4.99, barcode: '7890000000001', minStock: 3, ifoodCommission: 12 });
  try {
    const res = await get('/api/public/catalog');
    assert.equal(res.status, 200);
    const body = await res.json();
    const p = body.products.find(x => x.id === product.id);
    assert.ok(p, 'produto ativo aparece');
    assert.equal(p.sellPrice, 4.99);
    for (const secret of ['buyPrice', 'barcode', 'minStock', 'ifoodCommission', 'ifoodPrice', 'repricePrice', 'createdAt', 'updatedAt']) {
      assert.equal(secret in p, false, `${secret} não pode sair no catálogo público`);
    }
  } finally {
    await cleanupProduct(product.id);
  }
});

test('kit no catálogo público traz os componentes (estoque do kit vem deles)', async () => {
  const comp = await createTestProduct({ name: 'Componente Kit', stock: 9 });
  const kit = await createKitProduct([{ productId: comp.id, quantity: 3 }], { name: 'Kit Público', sellPrice: 20 });
  try {
    const body = await (await get('/api/public/catalog')).json();
    const k = body.products.find(x => x.id === kit.id);
    assert.ok(k);
    assert.equal(k.isKit, true);
    assert.deepEqual(k.kitItems, [{ productId: comp.id, quantity: 3 }]);
  } finally {
    await cleanupProduct(kit.id);
    await cleanupProduct(comp.id);
  }
});

test('foto do produto sai otimizada: WebP no tamanho pedido, cache de 1 ano, reaproveitada do disco', async () => {
  const fileName = `${testId('img')}.png`;
  const filePath = path.join(uploadsDir, fileName);
  fs.writeFileSync(filePath, await makePng(1200, 1600));
  createdFiles.push(filePath);
  const imageUrl = `/uploads/${fileName}`;
  const product = await createTestProduct({ name: 'Com Foto', imageUrl });
  try {
    const body = await (await get('/api/public/catalog')).json();
    const p = body.products.find(x => x.id === product.id);
    assert.equal(p.imageUrl, `/api/public/product-image/${product.id}?v=${productImageVersion(imageUrl)}`, 'catálogo aponta pra rota otimizada, não pro arquivo original');

    const res = await get(`${p.imageUrl}&w=320`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/webp');
    assert.match(res.headers.get('cache-control') || '', /max-age=31536000/);
    const buf = Buffer.from(await res.arrayBuffer());
    const { default: sharp } = await import('sharp');
    const meta = await sharp(buf).metadata();
    assert.equal(meta.format, 'webp');
    assert.ok(meta.width <= 320 && meta.height <= 320, `cabe em 320px (veio ${meta.width}x${meta.height})`);

    const cached = fs.readdirSync(path.join(uploadsDir, '.img-cache')).filter(f => f.startsWith(product.id));
    assert.ok(cached.length >= 1, 'arquivo otimizado guardado em disco');
    cached.forEach(f => createdFiles.push(path.join(uploadsDir, '.img-cache', f)));

    const again = await get(`${p.imageUrl}&w=320`);
    assert.equal(again.status, 200);
    assert.equal(Buffer.from(await again.arrayBuffer()).length, buf.length, 'segunda vez vem do cache');
  } finally {
    await cleanupProduct(product.id);
  }
});

test('foto: largura fora da lista é arredondada pra cima e versão errada não ganha cache longo', async () => {
  const fileName = `${testId('img')}.png`;
  const filePath = path.join(uploadsDir, fileName);
  fs.writeFileSync(filePath, await makePng(900, 900));
  createdFiles.push(filePath);
  const product = await createTestProduct({ name: 'Foto W', imageUrl: `/uploads/${fileName}` });
  try {
    const res = await get(`/api/public/product-image/${product.id}?w=200&v=versao-velha`);
    assert.equal(res.status, 200);
    assert.doesNotMatch(res.headers.get('cache-control') || '', /immutable/);
    const { default: sharp } = await import('sharp');
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
    assert.equal(meta.width, 320, '200 vira o próximo tamanho da lista (320)');
    fs.readdirSync(path.join(uploadsDir, '.img-cache')).filter(f => f.startsWith(product.id))
      .forEach(f => createdFiles.push(path.join(uploadsDir, '.img-cache', f)));
  } finally {
    await cleanupProduct(product.id);
  }
});

test('foto: caminho com "../" não sai da pasta de uploads', async () => {
  const product = await createTestProduct({ name: 'Traversal', imageUrl: '/uploads/../package.json' });
  try {
    const res = await get(`/api/public/product-image/${product.id}?w=320`);
    assert.equal(res.status, 404, 'lê só uploads/package.json (não existe), nunca o package.json do projeto');
  } finally {
    await cleanupProduct(product.id);
  }
});

test('foto: link para rede interna não é buscado pelo servidor (cai pro link original)', async () => {
  const product = await createTestProduct({ name: 'SSRF', imageUrl: 'http://127.0.0.1:5432/segredo.png' });
  try {
    const res = await get(`/api/public/product-image/${product.id}?w=320`);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), 'http://127.0.0.1:5432/segredo.png');
  } finally {
    await cleanupProduct(product.id);
  }
});

test('produto sem foto responde 404', async () => {
  const product = await createTestProduct({ name: 'Sem foto', imageUrl: null });
  try {
    assert.equal((await get(`/api/public/product-image/${product.id}?w=320`)).status, 404);
  } finally {
    await cleanupProduct(product.id);
  }
});
