import fs from 'fs';
import path from 'path';

// Fotos enviadas pelo sistema (/uploads/...) guardadas no BANCO.
//
// Antes ficavam só no disco do container, e o EasyPanel recria o container a
// cada deploy sem o volume de uploads (a montagem feita por fora do EasyPanel
// não sobrevive ao redeploy) — a foto enviada sumia no push seguinte. Agora o
// banco é a cópia oficial; o disco é só cache, refeito sob demanda.
//
// Toda foto é guardada COMPACTADA: WebP, no máximo 1600px no maior lado
// (uma foto de celular de 3-5 MB vira algo em torno de 100-200 KB).

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const MAX_STORED_SIDE = 1600;
const WEBP_QUALITY = 80;

const newFilename = () => `${Date.now()}-${Math.random().toString(36).substring(2, 8)}.webp`;

// Nome vindo da URL: só o nome do arquivo, nunca um caminho
export const safeUploadName = (raw) => {
  const name = path.basename(String(raw || ''));
  return /^[A-Za-z0-9._-]{1,120}$/.test(name) && !name.startsWith('.') ? name : null;
};

// Tipo real pelo conteúdo (fotos antigas recompactadas mantêm o nome .jpg)
export const sniffImageMime = (buf) => {
  if (!buf || buf.length < 12) return 'application/octet-stream';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') return 'image/png';
  if (buf.toString('ascii', 0, 3) === 'GIF') return 'image/gif';
  if (buf.toString('ascii', 4, 12).includes('ftypavif')) return 'image/avif';
  return 'application/octet-stream';
};

// Compacta pra WebP (girando conforme o EXIF do celular). Se o sharp não
// reconhecer o arquivo, recusa — não é imagem. Um WebP que já veio menor
// que o resultado é mantido como está.
export const compressImage = async (buffer) => {
  const { default: sharp } = await import('sharp');
  const image = sharp(buffer, { failOn: 'error' });
  const meta = await image.metadata();
  if (!meta.format) throw new Error('arquivo não é uma imagem');
  const data = await image
    .rotate()
    .resize({ width: MAX_STORED_SIDE, height: MAX_STORED_SIDE, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: WEBP_QUALITY, effort: 5 })
    .toBuffer();
  if (meta.format === 'webp' && buffer.length <= data.length) return { data: buffer, mimeType: 'image/webp' };
  return { data, mimeType: 'image/webp' };
};

export async function saveUpload(prisma, uploadsDir, buffer) {
  if (!buffer?.length) throw new Error('imagem vazia');
  if (buffer.length > MAX_UPLOAD_BYTES) throw new Error('imagem grande demais');
  const { data, mimeType } = await compressImage(buffer);
  const filename = newFilename();
  await prisma.uploadedFile.create({ data: { filename, mimeType, size: data.length, data } });
  // Cache em disco: se falhar, a foto continua salva no banco
  await fs.promises.writeFile(path.join(uploadsDir, filename), data).catch(() => {});
  return `/uploads/${filename}`;
}

// Disco primeiro (rápido); se não estiver lá (container novo), busca no banco
// e recria o arquivo pra próxima vez.
export async function readUpload(prisma, uploadsDir, rawName) {
  const filename = safeUploadName(rawName);
  if (!filename) return null;
  const file = path.join(uploadsDir, filename);
  try {
    const data = await fs.promises.readFile(file);
    return { data, mimeType: sniffImageMime(data) };
  } catch { /* não está no disco */ }
  const row = await prisma.uploadedFile.findUnique({ where: { filename }, select: { data: true, mimeType: true } });
  if (!row) return null;
  const data = Buffer.from(row.data);
  await fs.promises.writeFile(file, data).catch(() => {});
  return { data, mimeType: row.mimeType || sniffImageMime(data) };
}

// Fotos enviadas antes da compactação (JPEG/PNG cheios): recompacta em WebP
// uma vez, mantendo o MESMO nome (o endereço salvo no produto não muda).
// Roda em segundo plano no boot; só troca se ficar menor.
export async function recompressStoredUploads(prisma, uploadsDir) {
  const rows = await prisma.uploadedFile.findMany({
    where: { NOT: { mimeType: 'image/webp' } },
    select: { filename: true },
  });
  let done = 0;
  let saved = 0;
  for (const { filename } of rows) {
    try {
      const row = await prisma.uploadedFile.findUnique({ where: { filename }, select: { data: true, size: true } });
      if (!row) continue;
      const original = Buffer.from(row.data);
      const { data } = await compressImage(original);
      if (data.length >= original.length) {
        await prisma.uploadedFile.update({ where: { filename }, data: { mimeType: sniffImageMime(original) === 'image/webp' ? 'image/webp' : sniffImageMime(original) } });
        continue;
      }
      await prisma.uploadedFile.update({ where: { filename }, data: { data, size: data.length, mimeType: 'image/webp' } });
      await fs.promises.unlink(path.join(uploadsDir, filename)).catch(() => {});
      done++;
      saved += original.length - data.length;
    } catch (err) {
      console.warn(`[UPLOADS] não recompactou ${filename}: ${err.message}`);
    }
  }
  if (rows.length) console.log(`✅ Fotos enviadas: ${done} recompactada(s) em WebP, ${Math.round(saved / 1024)} KB economizados.`);
}
