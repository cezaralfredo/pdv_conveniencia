import fs from 'fs';
import path from 'path';

// Fotos enviadas pelo sistema (/uploads/...) guardadas no BANCO.
//
// Antes ficavam só no disco do container, e o EasyPanel recria o container a
// cada deploy sem o volume de uploads (a montagem feita por fora do EasyPanel
// não sobrevive ao redeploy) — a foto enviada sumia no push seguinte. Agora o
// banco é a cópia oficial; o disco é só cache, refeito sob demanda.

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const MAX_STORED_SIDE = 1600;

const newFilename = () => `${Date.now()}-${Math.random().toString(36).substring(2, 8)}.jpg`;

// Nome vindo da URL: só o nome do arquivo, nunca um caminho
export const safeUploadName = (raw) => {
  const name = path.basename(String(raw || ''));
  return /^[A-Za-z0-9._-]{1,120}$/.test(name) && !name.startsWith('.') ? name : null;
};

// Reduz fotos gigantes (câmera do celular) antes de guardar no banco;
// se o sharp não reconhecer o arquivo, recusa — não é imagem.
const normalizeImage = async (buffer) => {
  const { default: sharp } = await import('sharp');
  const image = sharp(buffer, { failOn: 'error' });
  const meta = await image.metadata();
  if (!meta.format) throw new Error('arquivo não é uma imagem');
  const tooBig = (meta.width || 0) > MAX_STORED_SIDE || (meta.height || 0) > MAX_STORED_SIDE || buffer.length > 1.5 * 1024 * 1024;
  if (!tooBig) return { data: buffer, mimeType: `image/${meta.format === 'jpg' ? 'jpeg' : meta.format}` };
  const data = await image
    .rotate()
    .resize({ width: MAX_STORED_SIDE, height: MAX_STORED_SIDE, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 85, mozjpeg: true })
    .toBuffer();
  return { data, mimeType: 'image/jpeg' };
};

export async function saveUpload(prisma, uploadsDir, buffer) {
  if (!buffer?.length) throw new Error('imagem vazia');
  if (buffer.length > MAX_UPLOAD_BYTES) throw new Error('imagem grande demais');
  const { data, mimeType } = await normalizeImage(buffer);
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
    return { data: await fs.promises.readFile(file), mimeType: null };
  } catch { /* não está no disco */ }
  const row = await prisma.uploadedFile.findUnique({ where: { filename }, select: { data: true, mimeType: true } });
  if (!row) return null;
  const data = Buffer.from(row.data);
  await fs.promises.writeFile(file, data).catch(() => {});
  return { data, mimeType: row.mimeType };
}
