import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { readUpload } from './uploadStore.js';

// Fotos do catálogo público otimizadas no servidor.
//
// Antes, o catálogo carregava cada foto direto da URL cadastrada — quase
// todas em sites de terceiros (lojas de onde a foto foi copiada), em tamanho
// cheio (uma lata de cerveja chegava a 1,4 MB) e sujeitas a sumir se o site
// de origem mudar. Agora o catálogo pede /api/public/product-image/:id?w=…:
// na primeira vez o servidor busca a original, gera um WebP no tamanho pedido
// e guarda em disco (uploads/.img-cache, volume persistente); dali em diante
// serve o arquivo pronto, com cache de 1 ano no navegador (a URL leva a
// versão da foto, então trocar a foto no cadastro gera URL nova).

export const PRODUCT_IMAGE_WIDTHS = [160, 320, 480, 800];
const DEFAULT_WIDTH = 480;
const MAX_SOURCE_BYTES = 12 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 10_000;

export const productImageVersion = (imageUrl) =>
  crypto.createHash('sha1').update(String(imageUrl)).digest('hex').slice(0, 12);

// URL pública (sem largura) que o catálogo usa no lugar da original.
export const publicProductImageUrl = (product) =>
  product?.imageUrl
    ? `/api/public/product-image/${encodeURIComponent(product.id)}?v=${productImageVersion(product.imageUrl)}`
    : null;

export const snapWidth = (raw) => {
  const w = Number.parseInt(raw, 10);
  if (!Number.isFinite(w) || w <= 0) return DEFAULT_WIDTH;
  return PRODUCT_IMAGE_WIDTHS.find(x => x >= w) ?? PRODUCT_IMAGE_WIDTHS[PRODUCT_IMAGE_WIDTHS.length - 1];
};

const readRemote = async (startUrl, assertSafeUrl) => {
  // Redirecionamento manual: cada salto é revalidado contra IP interno/privado
  // (com `follow`, um site externo podia redirecionar pra dentro da VPS).
  let url = startUrl;
  let res;
  for (let hop = 0; hop <= 3; hop++) {
    await assertSafeUrl(url);
    res = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: { 'User-Agent': 'Mozilla/5.0 (GeladaoSul catalog image optimizer)', Accept: 'image/*' },
      redirect: 'manual',
    });
    const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (!location) break;
    if (hop === 3) throw new Error('redirecionamentos demais');
    url = new URL(location, url).toString();
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const declared = Number(res.headers.get('content-length') || 0);
  if (declared > MAX_SOURCE_BYTES) throw new Error('imagem grande demais');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_SOURCE_BYTES) throw new Error('imagem grande demais');
  return buf;
};

const readSource = async (imageUrl, { prisma, uploadsDir, assertSafeUrl }) => {
  const dataMatch = /^data:image\/[a-zA-Z0-9.+-]+;base64,(.+)$/s.exec(imageUrl);
  if (dataMatch) return Buffer.from(dataMatch[1], 'base64');
  if (imageUrl.startsWith('/uploads/')) {
    // Disco ou banco (uploadStore); o nome nunca sai da pasta de uploads,
    // mesmo com "../" no valor salvo
    const found = await readUpload(prisma, uploadsDir, imageUrl.slice('/uploads/'.length));
    if (!found) throw Object.assign(new Error('foto enviada não encontrada'), { code: 'ENOENT' });
    return found.data;
  }
  if (/^https?:\/\//i.test(imageUrl)) return readRemote(imageUrl, assertSafeUrl);
  throw new Error('origem de imagem não suportada');
};

// Pré-gera as fotos dos produtos ativos nos tamanhos que o catálogo usa, em
// segundo plano e uma por vez (sem pico de CPU), pra nenhum cliente esperar a
// primeira conversão (~1-2 s baixando a original). Fotos já no disco são puladas.
export async function warmProductImages({ prisma, uploadsDir, assertSafeUrl, widths = [320, 480, 800] }) {
  const products = await prisma.product.findMany({
    where: { isActive: { not: false }, hideFromCatalog: { not: true }, imageUrl: { not: null } },
    select: { id: true, imageUrl: true },
  });
  let generated = 0;
  let failed = 0;
  for (const p of products) {
    if (!p.imageUrl) continue;
    for (const width of widths) {
      try {
        const { fromCache } = await getOptimizedProductImage({ prisma, productId: p.id, imageUrl: p.imageUrl, width, uploadsDir, assertSafeUrl });
        if (!fromCache) generated++;
      } catch {
        failed++;
      }
    }
  }
  console.log(`✅ Fotos do catálogo: ${generated} geradas agora, ${failed} com falha (caem pro link original), ${products.length} produtos com foto.`);
}

// Uma geração por arquivo de cache por vez (vários visitantes pedindo a mesma
// foto nova ao mesmo tempo esperam a mesma conversão).
const inFlight = new Map();

export async function getOptimizedProductImage({ prisma, productId, imageUrl, width, uploadsDir, assertSafeUrl }) {
  const cacheDir = path.join(uploadsDir, '.img-cache');
  const safeId = String(productId).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
  const file = path.join(cacheDir, `${safeId}-${width}-${productImageVersion(imageUrl)}.webp`);

  try {
    return { buffer: await fs.promises.readFile(file), fromCache: true };
  } catch { /* ainda não gerada */ }

  if (!inFlight.has(file)) {
    inFlight.set(file, (async () => {
      const source = await readSource(imageUrl, { prisma, uploadsDir, assertSafeUrl });
      const { default: sharp } = await import('sharp');
      const out = await sharp(source)
        .rotate()
        .resize({ width, height: width, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 78 })
        .toBuffer();
      await fs.promises.mkdir(cacheDir, { recursive: true });
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
      await fs.promises.writeFile(tmp, out);
      await fs.promises.rename(tmp, file);
      return out;
    })().finally(() => inFlight.delete(file)));
  }
  return { buffer: await inFlight.get(file), fromCache: false };
}
