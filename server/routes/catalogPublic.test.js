// Testes de integração — catálogo público (Postgres real, banco de teste):
// payload só com campos públicos, kits com componentes e fotos otimizadas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import prisma from '../db/client.js';
import { startTestServer, stopTestServer, api, testId, createTestProduct, createKitProduct, cleanupProduct } from './_testHarness.js';
import { productImageVersion } from '../services/productImages.js';
import { recompressStoredUploads } from '../services/uploadStore.js';
import { deleteSyncCache } from '../middleware/cache.js';
import { getPublicCatalog } from '../services/publicCatalog.js';
import { purgeCatalog } from '../utils/cloudflare.js';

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

test('foto enviada sobrevive a um deploy (disco apagado): vem do banco, no painel e no catálogo', async () => {
  const png = await makePng(2400, 1800);
  const up = await api('POST', '/api/upload-image', { image: `data:image/png;base64,${png.toString('base64')}` });
  assert.equal(up.status, 200);
  const imageUrl = up.json.url;
  assert.match(imageUrl, /^\/uploads\/[\w-]+\.webp$/, 'foto nova é guardada compactada em WebP');
  const filename = imageUrl.slice('/uploads/'.length);
  const row = await prisma.uploadedFile.findUnique({ where: { filename } });
  assert.ok(row, 'foto guardada no banco');
  assert.equal(row.mimeType, 'image/webp');
  assert.ok(row.size < png.length, 'guardada menor que a original');
  const { default: sharp } = await import('sharp');
  const stored = await sharp(Buffer.from(row.data)).metadata();
  assert.ok(stored.width <= 1600 && stored.height <= 1600, 'foto gigante reduzida antes de guardar');

  // Simula o container novo do deploy: nada no disco
  fs.rmSync(path.join(uploadsDir, filename), { force: true });
  const product = await createTestProduct({ name: 'Foto pós-deploy', imageUrl });
  try {
    const direct = await get(imageUrl);
    assert.equal(direct.status, 200, '/uploads/... responde mesmo sem o arquivo no disco');
    assert.equal(direct.headers.get('content-type'), 'image/webp');
    assert.ok(Buffer.from(await direct.arrayBuffer()).length > 0);
    assert.ok(fs.existsSync(path.join(uploadsDir, filename)), 'cache em disco refeito');

    fs.rmSync(path.join(uploadsDir, filename), { force: true });
    const res = await get(`/api/public/product-image/${product.id}?w=320&v=${productImageVersion(imageUrl)}`);
    assert.equal(res.status, 200, 'catálogo gera a foto otimizada a partir do banco');
    assert.equal(res.headers.get('content-type'), 'image/webp');
    fs.readdirSync(path.join(uploadsDir, '.img-cache')).filter(f => f.startsWith(product.id))
      .forEach(f => createdFiles.push(path.join(uploadsDir, '.img-cache', f)));
  } finally {
    createdFiles.push(path.join(uploadsDir, filename));
    await prisma.uploadedFile.delete({ where: { filename } }).catch(() => {});
    await cleanupProduct(product.id);
  }
});

test('foto antiga em JPEG é recompactada em WebP mantendo o mesmo endereço', async () => {
  const { default: sharp } = await import('sharp');
  // Foto "de celular" com textura (compacta de verdade, diferente de cor chapada)
  const noise = Buffer.alloc(1200 * 900 * 3);
  for (let i = 0; i < noise.length; i++) noise[i] = (i * 7919) % 251;
  const jpeg = await sharp(noise, { raw: { width: 1200, height: 900, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
  const filename = `${testId('old')}.jpg`;
  await prisma.uploadedFile.create({ data: { filename, mimeType: 'image/jpeg', size: jpeg.length, data: jpeg } });
  fs.writeFileSync(path.join(uploadsDir, filename), jpeg);
  createdFiles.push(path.join(uploadsDir, filename));
  try {
    await recompressStoredUploads(prisma, uploadsDir);
    const row = await prisma.uploadedFile.findUnique({ where: { filename } });
    assert.equal(row.mimeType, 'image/webp');
    assert.ok(row.size < jpeg.length, `ficou menor (${jpeg.length} → ${row.size} bytes)`);
    const res = await get(`/uploads/${filename}`);
    assert.equal(res.status, 200, 'mesmo endereço .jpg continua funcionando');
    assert.equal(res.headers.get('content-type'), 'image/webp', 'servida com o tipo real');
  } finally {
    await prisma.uploadedFile.delete({ where: { filename } }).catch(() => {});
  }
});

test('upload que não é imagem é recusado e nada é gravado', async () => {
  const before = await prisma.uploadedFile.count();
  const up = await api('POST', '/api/upload-image', { image: `data:image/png;base64,${Buffer.from('não sou uma imagem').toString('base64')}` });
  assert.notEqual(up.status, 200);
  assert.equal(await prisma.uploadedFile.count(), before);
});

test('/uploads com nome inválido ou inexistente responde 404', async () => {
  assert.equal((await get('/uploads/nao-existe-123.jpg')).status, 404);
  assert.equal((await get('/uploads/..%2F..%2Fpackage.json')).status, 404);
});

test('catálogo não fica guardado no navegador (F5 logo depois de editar mostra o novo)', async () => {
  const res = await get('/api/public/catalog');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-cache');
});

test('foto trocada aparece no catálogo logo após a edição, mesmo com montagem antiga em andamento', async () => {
  const product = await createTestProduct({ name: 'Troca de foto', imageUrl: 'https://example.com/antiga.png' });
  try {
    deleteSyncCache('public_catalog');
    // Montagem começa com a foto antiga…
    const slowBuild = getPublicCatalog(prisma);
    // …a edição acontece no meio dela (mesma ordem da rota: grava e limpa)
    await prisma.product.update({ where: { id: product.id }, data: { imageUrl: 'https://example.com/nova.png' } });
    purgeCatalog();
    await slowBuild;

    const { baseUrl } = await startTestServer();
    const body = await (await fetch(`${baseUrl}/api/public/catalog`)).json();
    const p = body.products.find(x => x.id === product.id);
    assert.equal(p.imageUrl, `/api/public/product-image/${product.id}?v=${productImageVersion('https://example.com/nova.png')}`, 'montagem antiga não voltou pro cache');
  } finally {
    await cleanupProduct(product.id);
  }
});

test('ordem das categorias: catálogo segue sortOrder e muda na hora ao reordenar', async () => {
  const a = await prisma.category.create({ data: { id: testId('cat'), name: `Zeta ${testId('n')}`, sortOrder: 1 } });
  const b = await prisma.category.create({ data: { id: testId('cat'), name: `Alfa ${testId('n')}`, sortOrder: 2 } });
  const semOrdem = await prisma.category.create({ data: { id: testId('cat'), name: `Beta ${testId('n')}` } });
  try {
    const body = await (await get('/api/public/catalog')).json();
    const pos = (n) => body.categoryOrder.indexOf(n);
    assert.ok(pos(a.name) >= 0 && pos(a.name) < pos(b.name), 'Zeta (1) antes de Alfa (2), mesmo fora da ordem alfabética');
    assert.ok(pos(b.name) < pos(semOrdem.name), 'categoria sem ordem vai depois das ordenadas');

    // Reordena pela rota do sistema (a mesma que a tela usa): Alfa primeiro
    const upd = await api('PUT', `/api/category/${b.id}`, { name: b.name, sortOrder: 0 });
    assert.equal(upd.status, 200, JSON.stringify(upd.json));
    const { baseUrl } = await startTestServer();
    const after = await (await fetch(`${baseUrl}/api/public/catalog`)).json(); // sem limpar cache à mão
    assert.ok(after.categoryOrder.indexOf(b.name) < after.categoryOrder.indexOf(a.name), 'catálogo atualizou sem esperar o cache');
  } finally {
    await prisma.category.deleteMany({ where: { id: { in: [a.id, b.id, semOrdem.id] } } });
  }
});

test('"ocultar do catálogo": some do catálogo na hora, volta ao desmarcar e salvar sem o campo não reexibe', async () => {
  const product = await createTestProduct({ name: 'Só no balcão', sellPrice: 7, wholesalePrice: 6 });
  const { baseUrl } = await startTestServer();
  const inCatalog = async () => {
    const body = await (await fetch(`${baseUrl}/api/public/catalog`)).json(); // sem limpar cache à mão
    return body.products.some(x => x.id === product.id);
  };
  const save = (extra) => api('PUT', `/api/products/${product.id}`, { name: product.name, sellPrice: 7, wholesalePrice: 6, ...extra });
  try {
    deleteSyncCache('public_catalog');
    assert.equal(await inCatalog(), true, 'aparece antes de marcar');

    const hide = await save({ hideFromCatalog: true });
    assert.equal(hide.status, 200, JSON.stringify(hide.json));
    assert.equal(await inCatalog(), false, 'some do catálogo logo após salvar');
    // No sistema (PDV/lista de produtos) continua existindo e ativo
    const row = await prisma.product.findUnique({ where: { id: product.id }, select: { isActive: true, hideFromCatalog: true } });
    assert.deepEqual(row, { isActive: true, hideFromCatalog: true });

    // Pedido do atacado não aceita o produto oculto
    const order = await fetch(`${baseUrl}/api/public/order`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerName: 'Teste', customerPhone: '85999999999', items: [{ productId: product.id, quantity: 1 }] }),
    });
    assert.equal(order.status, 400, 'atacado recusa produto oculto');

    const semCampo = await save({}); // ex.: recebimento/edição rápida, que não mandam o campo
    assert.equal(semCampo.status, 200);
    assert.equal(await inCatalog(), false, 'salvar sem o campo não reexibe');

    await save({ hideFromCatalog: false });
    assert.equal(await inCatalog(), true, 'volta ao desmarcar');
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
