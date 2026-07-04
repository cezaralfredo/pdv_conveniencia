import crypto from 'crypto';

// Compressão da logo em runtime — o valor armazenado no banco NUNCA é alterado.
// A logo original (~2 MB base64) vira um WebP de ~30-60 KB apenas na resposta HTTP.
// Se o sharp não estiver disponível no ambiente, serve a original sem quebrar nada.

const COMPRESS_MIN_BYTES = 100_000; // abaixo disso não vale o custo de comprimir
const MAX_DIMENSION = 512;          // logo é exibida em ≤ 96px; 512 cobre telas retina

// Cache por hash da origem: se a logo mudar no banco, o hash muda e recomprime.
let _cache = null; // { sourceHash, dataUrl }

const hashOf = (s) => crypto.createHash('sha1').update(s).digest('hex');

export async function getCompressedLogo(originalDataUrl) {
  if (!originalDataUrl || typeof originalDataUrl !== 'string') return originalDataUrl;

  // URLs http(s) ou dados não-base64: repassa como está
  const match = /^data:image\/([a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(originalDataUrl);
  if (!match) return originalDataUrl;

  const sourceHash = hashOf(originalDataUrl);
  if (_cache && _cache.sourceHash === sourceHash) return _cache.dataUrl;

  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length < COMPRESS_MIN_BYTES) {
    _cache = { sourceHash, dataUrl: originalDataUrl };
    return originalDataUrl;
  }

  try {
    const { default: sharp } = await import('sharp');
    const out = await sharp(buffer)
      .resize({ width: MAX_DIMENSION, height: MAX_DIMENSION, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
    const dataUrl = `data:image/webp;base64,${out.toString('base64')}`;
    console.log(`[LOGO] Comprimida em runtime: ${Math.round(buffer.length / 1024)} KB → ${Math.round(out.length / 1024)} KB`);
    _cache = { sourceHash, dataUrl };
    return dataUrl;
  } catch (e) {
    // sharp indisponível ou imagem inválida — serve a original (comportamento anterior)
    console.warn('[LOGO] Compressão indisponível, servindo original:', e.message);
    _cache = { sourceHash, dataUrl: originalDataUrl };
    return originalDataUrl;
  }
}

// Usado pelos testes e pelo clearLogoCache
export function clearCompressedLogoCache() {
  _cache = null;
}
